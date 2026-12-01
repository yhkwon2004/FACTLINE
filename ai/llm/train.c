/*
 * Trainer for the conversation model: a decoder-only Transformer, written from
 * scratch in C with no dependencies beyond the standard library.
 *
 * It is the same model as src/domain/ai/nn/transformer.ts (pre-norm blocks,
 * ReLU MLP, output layer tied to the token embedding), with the same
 * hand-derived backward pass. The TypeScript version stays the reference: its
 * gradients are checked against finite differences in the tests, and
 * scripts/llm/check.ts verifies that this file computes the same loss from the
 * same weights. C is used here only because training millions of parameters
 * needs vectorised loops and several cores.
 *
 *   gcc -O3 -march=native -ffast-math -fopenmp ai/llm/train.c -lm -o ai/llm/build/train
 *   gcc -O2 -DDOUBLE ai/llm/train.c -lm -o ai/llm/build/gradcheck   (double precision, for mode=gradcheck)
 *
 * Arguments are key=value pairs; see `options` in main.
 */
#define _POSIX_C_SOURCE 200809L
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#ifdef _OPENMP
#include <omp.h>
#else
static int omp_get_max_threads(void) { return 1; }
static int omp_get_thread_num(void) { return 0; }
#endif

#ifdef DOUBLE
typedef double real;
#define PROBABILITY_FLOOR 0.0
#else
typedef float real;
/* Vocabulary entries the model already rules out contribute nothing measurable to the gradient. */
#define PROBABILITY_FLOOR 1e-6
#endif

#define EPSILON 1e-5

typedef struct { int vocab, context, width, heads, layers, hidden; } Config;

typedef struct { size_t ln1g, ln1b, qw, qb, kw, kb, vw, vb, ow, ob, ln2g, ln2b, f1w, f1b, f2w, f2b; } LayerAt;
typedef struct { size_t token, position; LayerAt *layer; size_t lng, lnb, outb, total; } Layout;

/* Same order as parameterShapes() in transformer.ts, so weights can be exchanged as one array. */
static Layout layout(const Config *c) {
  Layout L;
  size_t at = 0, d = c->width, h = c->hidden;
  L.token = at; at += (size_t)c->vocab * d;
  L.position = at; at += (size_t)c->context * d;
  L.layer = malloc(sizeof(LayerAt) * c->layers);
  for (int l = 0; l < c->layers; l++) {
    LayerAt *a = &L.layer[l];
    a->ln1g = at; at += d; a->ln1b = at; at += d;
    a->qw = at; at += d * d; a->qb = at; at += d;
    a->kw = at; at += d * d; a->kb = at; at += d;
    a->vw = at; at += d * d; a->vb = at; at += d;
    a->ow = at; at += d * d; a->ob = at; at += d;
    a->ln2g = at; at += d; a->ln2b = at; at += d;
    a->f1w = at; at += d * h; a->f1b = at; at += h;
    a->f2w = at; at += h * d; a->f2b = at; at += d;
  }
  L.lng = at; at += d; L.lnb = at; at += d;
  L.outb = at; at += c->vocab;
  L.total = at;
  return L;
}

/* ---- Random numbers ------------------------------------------------------ */

static inline uint64_t next_random(uint64_t *state) {
  uint64_t z = (*state += 0x9E3779B97F4A7C15ULL);
  z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
  z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
  return z ^ (z >> 31);
}
static inline double uniform(uint64_t *state) { return (double)(next_random(state) >> 11) / 9007199254740992.0; }
static double normal(uint64_t *state) {
  double u = 1.0 - uniform(state), v = uniform(state);
  return sqrt(-2.0 * log(u)) * cos(6.283185307179586 * v);
}

static void init_parameters(const Config *c, const Layout *L, real *p, uint64_t seed) {
  uint64_t state = seed;
  size_t d = c->width, h = c->hidden;
  double small = 0.02 / sqrt(2.0 * c->layers);
  memset(p, 0, sizeof(real) * L->total);
  for (size_t i = 0; i < (size_t)c->vocab * d; i++) p[L->token + i] = (real)(normal(&state) * 0.02);
  for (size_t i = 0; i < (size_t)c->context * d; i++) p[L->position + i] = (real)(normal(&state) * 0.02);
  for (int l = 0; l < c->layers; l++) {
    const LayerAt *a = &L->layer[l];
    for (size_t i = 0; i < d; i++) p[a->ln1g + i] = p[a->ln2g + i] = 1;
    for (size_t i = 0; i < d * d; i++) {
      p[a->qw + i] = (real)(normal(&state) * 0.02);
      p[a->kw + i] = (real)(normal(&state) * 0.02);
      p[a->vw + i] = (real)(normal(&state) * 0.02);
      /* Residual branches start small so a deep stack begins close to the identity. */
      p[a->ow + i] = (real)(normal(&state) * small);
    }
    for (size_t i = 0; i < d * h; i++) p[a->f1w + i] = (real)(normal(&state) * 0.02);
    for (size_t i = 0; i < h * d; i++) p[a->f2w + i] = (real)(normal(&state) * small);
  }
  for (size_t i = 0; i < d; i++) p[L->lng + i] = 1;
}

/* ---- Layers -------------------------------------------------------------- */

/* y = x.W + b, with x: rows x ins and W: ins x outs (row-major). */
static void linear(const real *restrict x, int rows, int ins, int outs, const real *restrict w, const real *restrict b, real *restrict y) {
  for (int r = 0; r < rows; r++) {
    const real *xr = x + (size_t)r * ins;
    real *yr = y + (size_t)r * outs;
    memcpy(yr, b, sizeof(real) * outs);
    for (int i = 0; i < ins; i++) {
      const real value = xr[i];
      if (value == 0) continue;
      const real *wi = w + (size_t)i * outs;
      for (int o = 0; o < outs; o++) yr[o] += value * wi[o];
    }
  }
}

/* Accumulates dW and db; writes dx when it is wanted. */
static void linear_backward(const real *restrict dy, const real *restrict x, int rows, int ins, int outs,
                            const real *restrict w, real *restrict dw, real *restrict db, real *restrict dx) {
  for (int r = 0; r < rows; r++) {
    const real *xr = x + (size_t)r * ins;
    const real *gr = dy + (size_t)r * outs;
    for (int o = 0; o < outs; o++) db[o] += gr[o];
    for (int i = 0; i < ins; i++) {
      const real value = xr[i];
      real *dwi = dw + (size_t)i * outs;
      if (value != 0) for (int o = 0; o < outs; o++) dwi[o] += value * gr[o];
    }
    if (dx) {
      real *dxr = dx + (size_t)r * ins;
      for (int i = 0; i < ins; i++) {
        const real *wi = w + (size_t)i * outs;
        real sum = 0;
        for (int o = 0; o < outs; o++) sum += gr[o] * wi[o];
        dxr[i] = sum;
      }
    }
  }
}

static void layer_norm(const real *x, int rows, int d, const real *gain, const real *bias, real *y, real *normalised, real *deviation) {
  for (int r = 0; r < rows; r++) {
    const real *xr = x + (size_t)r * d;
    real *nr = normalised + (size_t)r * d, *yr = y + (size_t)r * d;
    double mean = 0, variance = 0;
    for (int i = 0; i < d; i++) mean += xr[i];
    mean /= d;
    for (int i = 0; i < d; i++) { double delta = xr[i] - mean; variance += delta * delta; }
    const real sigma = (real)sqrt(variance / d + EPSILON);
    deviation[r] = sigma;
    for (int i = 0; i < d; i++) {
      const real n = (real)((xr[i] - mean) / sigma);
      nr[i] = n;
      yr[i] = n * gain[i] + bias[i];
    }
  }
}

static void layer_norm_backward(const real *dy, const real *normalised, const real *deviation, int rows, int d,
                                const real *gain, real *dgain, real *dbias, real *dx) {
  for (int r = 0; r < rows; r++) {
    const real *gr = dy + (size_t)r * d, *nr = normalised + (size_t)r * d;
    real *dxr = dx + (size_t)r * d;
    double sum = 0, weighted = 0;
    for (int i = 0; i < d; i++) {
      const real g = gr[i], n = nr[i];
      dbias[i] += g;
      dgain[i] += g * n;
      const real dn = g * gain[i];
      sum += dn;
      weighted += dn * n;
    }
    sum /= d;
    weighted /= d;
    /* Derivative of (x - mean)/sigma: remove the mean of the gradient and its projection on the output. */
    for (int i = 0; i < d; i++) dxr[i] = (real)((gr[i] * gain[i] - sum - nr[i] * weighted) / deviation[r]);
  }
}

/* ---- One sequence -------------------------------------------------------- */

typedef struct {
  real *input, *n1, *sd1, *a, *q, *k, *v, *att, *mixed, *middle, *n2, *sd2, *m, *act, *drop_a, *drop_f;
} LayerCache;

typedef struct {
  LayerCache *layer;
  real *h, *drop_e, *final_in, *nf, *sdf, *final, *prob;
  real *s1, *s2, *s3, *s4, *s5, *s6, *sh, *srow; /* scratch for the backward pass */
  real *grad;
  uint64_t rng;
} Work;

static real *alloc_real(size_t count) {
  real *block = calloc(count ? count : 1, sizeof(real));
  if (!block) { fprintf(stderr, "out of memory\n"); exit(1); }
  return block;
}

static Work make_work(const Config *c, const Layout *L, int with_gradient) {
  Work w;
  size_t T = c->context, d = c->width, h = c->hidden;
  w.layer = malloc(sizeof(LayerCache) * c->layers);
  for (int l = 0; l < c->layers; l++) {
    LayerCache *b = &w.layer[l];
    b->input = alloc_real(T * d); b->n1 = alloc_real(T * d); b->sd1 = alloc_real(T); b->a = alloc_real(T * d);
    b->q = alloc_real(T * d); b->k = alloc_real(T * d); b->v = alloc_real(T * d);
    b->att = alloc_real((size_t)c->heads * T * T); b->mixed = alloc_real(T * d); b->middle = alloc_real(T * d);
    b->n2 = alloc_real(T * d); b->sd2 = alloc_real(T); b->m = alloc_real(T * d); b->act = alloc_real(T * h);
    b->drop_a = alloc_real(T * d); b->drop_f = alloc_real(T * d);
  }
  w.h = alloc_real(T * d); w.drop_e = alloc_real(T * d); w.final_in = alloc_real(T * d);
  w.nf = alloc_real(T * d); w.sdf = alloc_real(T); w.final = alloc_real(T * d); w.prob = alloc_real(T * (size_t)c->vocab);
  w.s1 = alloc_real(T * d); w.s2 = alloc_real(T * d); w.s3 = alloc_real(T * d); w.s4 = alloc_real(T * d);
  w.s5 = alloc_real(T * d); w.s6 = alloc_real(T * d); w.sh = alloc_real(T * h); w.srow = alloc_real(T);
  w.grad = with_gradient ? alloc_real(L->total) : NULL;
  w.rng = 1;
  return w;
}

static void drop_mask(real *mask, size_t size, double rate, uint64_t *rng) {
  const real keep = (real)(1.0 / (1.0 - rate));
  for (size_t i = 0; i < size; i++) mask[i] = uniform(rng) < rate ? 0 : keep;
}

typedef struct {
  double weighted;      /* sum of weight x cross-entropy */
  double weight;        /* sum of weights */
  double plain;         /* sum of cross-entropy over all positions */
  double reply;         /* sum of cross-entropy over reply tokens (weight 1) */
  long reply_count, reply_correct;
} Loss;

/*
 * Run the model over tokens[0..T]; position t predicts tokens[t+1]. `weights`
 * are per target token in hundredths (NULL = all 1). Returns the losses and
 * leaves everything the backward pass needs in `w`.
 */
static Loss forward(const Config *c, const Layout *L, const real *p, Work *w, const uint16_t *tokens, const uint8_t *weights, int T, double dropout) {
  const int d = c->width, heads = c->heads, hidden = c->hidden, vocab = c->vocab;
  const int head_width = d / heads;
  const real scale = (real)(1.0 / sqrt((double)head_width));
  const real *token = p + L->token, *position = p + L->position;
  real *h = w->h;
  for (int t = 0; t < T; t++)
    for (int i = 0; i < d; i++) h[(size_t)t * d + i] = token[(size_t)tokens[t] * d + i] + position[(size_t)t * d + i];
  if (dropout > 0) {
    drop_mask(w->drop_e, (size_t)T * d, dropout, &w->rng);
    for (size_t i = 0; i < (size_t)T * d; i++) h[i] *= w->drop_e[i];
  }
  for (int l = 0; l < c->layers; l++) {
    const LayerAt *a = &L->layer[l];
    LayerCache *b = &w->layer[l];
    memcpy(b->input, h, sizeof(real) * T * d);
    layer_norm(b->input, T, d, p + a->ln1g, p + a->ln1b, b->a, b->n1, b->sd1);
    linear(b->a, T, d, d, p + a->qw, p + a->qb, b->q);
    linear(b->a, T, d, d, p + a->kw, p + a->kb, b->k);
    linear(b->a, T, d, d, p + a->vw, p + a->vb, b->v);
    memset(b->mixed, 0, sizeof(real) * T * d);
    /* att[head][t][s] for s <= t; later positions are never read (the causal mask). */
    for (int head = 0; head < heads; head++) {
      const int offset = head * head_width;
      for (int t = 0; t < T; t++) {
        real *row = b->att + ((size_t)head * T + t) * T;
        const real *qt = b->q + (size_t)t * d + offset;
        real peak = -INFINITY;
        for (int s = 0; s <= t; s++) {
          const real *ks = b->k + (size_t)s * d + offset;
          real dot = 0;
          for (int i = 0; i < head_width; i++) dot += qt[i] * ks[i];
          row[s] = dot * scale;
          if (row[s] > peak) peak = row[s];
        }
        double total = 0;
        for (int s = 0; s <= t; s++) { row[s] = (real)exp((double)(row[s] - peak)); total += row[s]; }
        real *mt = b->mixed + (size_t)t * d + offset;
        for (int s = 0; s <= t; s++) {
          const real weight = (row[s] = (real)(row[s] / total));
          const real *vs = b->v + (size_t)s * d + offset;
          for (int i = 0; i < head_width; i++) mt[i] += weight * vs[i];
        }
      }
    }
    real *projected = w->s1;
    linear(b->mixed, T, d, d, p + a->ow, p + a->ob, projected);
    if (dropout > 0) {
      drop_mask(b->drop_a, (size_t)T * d, dropout, &w->rng);
      for (size_t i = 0; i < (size_t)T * d; i++) projected[i] *= b->drop_a[i];
    }
    for (size_t i = 0; i < (size_t)T * d; i++) b->middle[i] = b->input[i] + projected[i];
    layer_norm(b->middle, T, d, p + a->ln2g, p + a->ln2b, b->m, b->n2, b->sd2);
    linear(b->m, T, d, hidden, p + a->f1w, p + a->f1b, b->act);
    for (size_t i = 0; i < (size_t)T * hidden; i++) if (b->act[i] < 0) b->act[i] = 0;
    real *fed = w->s1;
    linear(b->act, T, hidden, d, p + a->f2w, p + a->f2b, fed);
    if (dropout > 0) {
      drop_mask(b->drop_f, (size_t)T * d, dropout, &w->rng);
      for (size_t i = 0; i < (size_t)T * d; i++) fed[i] *= b->drop_f[i];
    }
    for (size_t i = 0; i < (size_t)T * d; i++) h[i] = b->middle[i] + fed[i];
  }
  memcpy(w->final_in, h, sizeof(real) * T * d);
  layer_norm(w->final_in, T, d, p + L->lng, p + L->lnb, w->final, w->nf, w->sdf);

  /* Output layer tied to the token embedding: logit[t][v] = final[t] . token[v] + bias[v]. */
  Loss loss = {0, 0, 0, 0, 0, 0};
  const real *bias = p + L->outb;
  for (int t = 0; t < T; t++) {
    real *row = w->prob + (size_t)t * vocab;
    const real *ft = w->final + (size_t)t * d;
    real peak = -INFINITY;
    int best = 0;
    for (int v = 0; v < vocab; v++) {
      const real *tv = token + (size_t)v * d;
      real dot = bias[v];
      for (int i = 0; i < d; i++) dot += ft[i] * tv[i];
      row[v] = dot;
      if (dot > peak) { peak = dot; best = v; }
    }
    double total = 0;
    for (int v = 0; v < vocab; v++) { row[v] = (real)exp((double)(row[v] - peak)); total += row[v]; }
    const real inverse = (real)(1.0 / total);
    for (int v = 0; v < vocab; v++) row[v] *= inverse;
    const int target = tokens[t + 1];
    const double weight = weights ? weights[t + 1] / 100.0 : 1.0;
    double hit = row[target];
    hit = -log(hit > 1e-30 ? hit : 1e-30);
    loss.plain += hit;
    loss.weighted += weight * hit;
    loss.weight += weight;
    if (!weights || weights[t + 1] >= 100) {
      loss.reply += hit;
      loss.reply_count++;
      if (best == target) loss.reply_correct++;
    }
  }
  return loss;
}

/* Accumulate into w->grad the gradient of (sum of weight x cross-entropy) x `scale`. */
static void backward(const Config *c, const Layout *L, const real *p, Work *w, const uint16_t *tokens, const uint8_t *weights, int T, double scale_loss, int dropout) {
  const int d = c->width, heads = c->heads, hidden = c->hidden, vocab = c->vocab;
  const int head_width = d / heads;
  const real scale = (real)(1.0 / sqrt((double)head_width));
  const real *token = p + L->token;
  real *g = w->grad;
  real *dfinal = w->s1;
  memset(dfinal, 0, sizeof(real) * T * d);
  /* Softmax with cross-entropy: d(loss)/d(logit) = (probability - target) x weight. */
  for (int t = 0; t < T; t++) {
    const real *row = w->prob + (size_t)t * vocab;
    const real *ft = w->final + (size_t)t * d;
    real *dft = dfinal + (size_t)t * d;
    const int target = tokens[t + 1];
    const real weight = (real)((weights ? weights[t + 1] / 100.0 : 1.0) * scale_loss);
    if (weight == 0) continue;
    for (int v = 0; v < vocab; v++) {
      if (v != target && row[v] < PROBABILITY_FLOOR) continue;
      const real delta = (row[v] - (v == target ? 1 : 0)) * weight;
      g[L->outb + v] += delta;
      real *gt = g + L->token + (size_t)v * d;
      const real *tv = token + (size_t)v * d;
      for (int i = 0; i < d; i++) { gt[i] += delta * ft[i]; dft[i] += delta * tv[i]; }
    }
  }
  real *dh = w->s2;
  layer_norm_backward(dfinal, w->nf, w->sdf, T, d, p + L->lng, g + L->lng, g + L->lnb, dh);

  for (int l = c->layers - 1; l >= 0; l--) {
    const LayerAt *a = &L->layer[l];
    LayerCache *b = &w->layer[l];
    /* MLP branch; the residual passes dh straight through to `middle`. */
    real *dfed = w->s1;
    if (dropout) for (size_t i = 0; i < (size_t)T * d; i++) dfed[i] = dh[i] * b->drop_f[i];
    else memcpy(dfed, dh, sizeof(real) * T * d);
    real *dact = w->sh;
    linear_backward(dfed, b->act, T, hidden, d, p + a->f2w, g + a->f2w, g + a->f2b, dact);
    for (size_t i = 0; i < (size_t)T * hidden; i++) if (b->act[i] <= 0) dact[i] = 0;
    real *dm = w->s1;
    linear_backward(dact, b->m, T, d, hidden, p + a->f1w, g + a->f1w, g + a->f1b, dm);
    real *dmiddle = w->s3;
    layer_norm_backward(dm, b->n2, b->sd2, T, d, p + a->ln2g, g + a->ln2g, g + a->ln2b, dmiddle);
    for (size_t i = 0; i < (size_t)T * d; i++) dmiddle[i] += dh[i];

    /* Attention branch. */
    real *dprojected = w->s1;
    if (dropout) for (size_t i = 0; i < (size_t)T * d; i++) dprojected[i] = dmiddle[i] * b->drop_a[i];
    else memcpy(dprojected, dmiddle, sizeof(real) * T * d);
    real *dmixed = w->s2;
    linear_backward(dprojected, b->mixed, T, d, d, p + a->ow, g + a->ow, g + a->ob, dmixed);
    real *dq = w->s4, *dk = w->s5, *dv = w->s6;
    memset(dq, 0, sizeof(real) * T * d); memset(dk, 0, sizeof(real) * T * d); memset(dv, 0, sizeof(real) * T * d);
    real *dweight = w->srow;
    for (int head = 0; head < heads; head++) {
      const int offset = head * head_width;
      for (int t = 0; t < T; t++) {
        const real *row = b->att + ((size_t)head * T + t) * T;
        const real *gm = dmixed + (size_t)t * d + offset;
        double expected = 0;
        for (int s = 0; s <= t; s++) {
          const real weight = row[s];
          const real *vs = b->v + (size_t)s * d + offset;
          real *dvs = dv + (size_t)s * d + offset;
          real dot = 0;
          for (int i = 0; i < head_width; i++) { dot += gm[i] * vs[i]; dvs[i] += weight * gm[i]; }
          dweight[s] = dot;
          expected += weight * dot;
        }
        /* Through the softmax, then into the query and the keys. */
        real *dqt = dq + (size_t)t * d + offset;
        const real *qt = b->q + (size_t)t * d + offset;
        for (int s = 0; s <= t; s++) {
          const real dscore = (real)(row[s] * (dweight[s] - expected)) * scale;
          if (dscore == 0) continue;
          const real *ks = b->k + (size_t)s * d + offset;
          real *dks = dk + (size_t)s * d + offset;
          for (int i = 0; i < head_width; i++) { dqt[i] += dscore * ks[i]; dks[i] += dscore * qt[i]; }
        }
      }
    }
    real *da = w->s1, *da2 = w->s2;
    linear_backward(dq, b->a, T, d, d, p + a->qw, g + a->qw, g + a->qb, da);
    linear_backward(dk, b->a, T, d, d, p + a->kw, g + a->kw, g + a->kb, da2);
    for (size_t i = 0; i < (size_t)T * d; i++) da[i] += da2[i];
    linear_backward(dv, b->a, T, d, d, p + a->vw, g + a->vw, g + a->vb, da2);
    for (size_t i = 0; i < (size_t)T * d; i++) da[i] += da2[i];
    dh = w->s2;
    layer_norm_backward(da, b->n1, b->sd1, T, d, p + a->ln1g, g + a->ln1g, g + a->ln1b, dh);
    for (size_t i = 0; i < (size_t)T * d; i++) dh[i] += dmiddle[i];
  }
  for (int t = 0; t < T; t++) {
    real *gt = g + L->token + (size_t)tokens[t] * d, *gp = g + L->position + (size_t)t * d;
    const real *dht = dh + (size_t)t * d, *mask = w->drop_e + (size_t)t * d;
    for (int i = 0; i < d; i++) {
      const real gradient = dropout ? dht[i] * mask[i] : dht[i];
      gt[i] += gradient;
      gp[i] += gradient;
    }
  }
}

/* ---- Data ---------------------------------------------------------------- */

typedef struct { int count, vocab, context; uint16_t **tokens; uint8_t **weights; int *length; long total; } Data;

static Data load_data(const char *path) {
  Data data = {0, 0, 0, NULL, NULL, NULL, 0};
  FILE *file = fopen(path, "rb");
  if (!file) { fprintf(stderr, "cannot open %s\n", path); exit(1); }
  char magic[4];
  uint32_t header[4];
  if (fread(magic, 1, 4, file) != 4 || memcmp(magic, "EUML", 4) || fread(header, 4, 4, file) != 4 || header[0] != 1) {
    fprintf(stderr, "%s is not a token file\n", path); exit(1);
  }
  data.vocab = header[1]; data.context = header[2]; data.count = header[3];
  data.tokens = malloc(sizeof(uint16_t *) * data.count);
  data.weights = malloc(sizeof(uint8_t *) * data.count);
  data.length = malloc(sizeof(int) * data.count);
  for (int i = 0; i < data.count; i++) {
    uint16_t length;
    if (fread(&length, 2, 1, file) != 1) { fprintf(stderr, "truncated token file\n"); exit(1); }
    data.length[i] = length;
    data.tokens[i] = malloc(2 * length);
    data.weights[i] = malloc(length);
    if (fread(data.tokens[i], 2, length, file) != length || fread(data.weights[i], 1, length, file) != length) { fprintf(stderr, "truncated token file\n"); exit(1); }
    data.total += length;
  }
  fclose(file);
  return data;
}

/* ---- Files --------------------------------------------------------------- */

static void save_model(const char *path, const Config *c, const real *p, size_t total) {
  FILE *file = fopen(path, "wb");
  if (!file) { fprintf(stderr, "cannot write %s\n", path); exit(1); }
  uint32_t header[7] = {1, c->vocab, c->context, c->width, c->heads, c->layers, c->hidden};
  fwrite("EUMW", 1, 4, file);
  fwrite(header, 4, 7, file);
  for (size_t i = 0; i < total; i++) { float value = (float)p[i]; fwrite(&value, 4, 1, file); }
  fclose(file);
}

static int load_model(const char *path, Config *c, real **p) {
  FILE *file = fopen(path, "rb");
  if (!file) return 0;
  char magic[4];
  uint32_t header[7];
  if (fread(magic, 1, 4, file) != 4 || memcmp(magic, "EUMW", 4) || fread(header, 4, 7, file) != 7) { fclose(file); return 0; }
  c->vocab = header[1]; c->context = header[2]; c->width = header[3]; c->heads = header[4]; c->layers = header[5]; c->hidden = header[6];
  Layout L = layout(c);
  *p = alloc_real(L.total);
  for (size_t i = 0; i < L.total; i++) { float value; if (fread(&value, 4, 1, file) != 1) { fclose(file); return 0; } (*p)[i] = value; }
  fclose(file);
  free(L.layer);
  return 1;
}

static double seconds(void) {
  struct timespec now;
  clock_gettime(CLOCK_MONOTONIC, &now);
  return now.tv_sec + now.tv_nsec * 1e-9;
}

/* ---- Evaluation ---------------------------------------------------------- */

static Loss evaluate(const Config *c, const Layout *L, const real *p, Work *works, const Data *data, int limit) {
  int count = limit > 0 && limit < data->count ? limit : data->count;
  Loss total = {0, 0, 0, 0, 0, 0};
  double weighted = 0, weight = 0, plain = 0, reply = 0;
  long reply_count = 0, reply_correct = 0;
#pragma omp parallel for schedule(dynamic, 4) reduction(+ : weighted, weight, plain, reply, reply_count, reply_correct)
  for (int i = 0; i < count; i++) {
    Work *w = &works[omp_get_thread_num()];
    Loss one = forward(c, L, p, w, data->tokens[i], data->weights[i], data->length[i] - 1, 0);
    weighted += one.weighted; weight += one.weight; plain += one.plain; reply += one.reply;
    reply_count += one.reply_count; reply_correct += one.reply_correct;
  }
  total.weighted = weighted; total.weight = weight; total.plain = plain; total.reply = reply;
  total.reply_count = reply_count; total.reply_correct = reply_correct;
  return total;
}

/* ---- Main ---------------------------------------------------------------- */

static const char *option(int argc, char **argv, const char *key, const char *fallback) {
  size_t length = strlen(key);
  for (int i = 1; i < argc; i++)
    if (!strncmp(argv[i], key, length) && argv[i][length] == '=') return argv[i] + length + 1;
  return fallback;
}

int main(int argc, char **argv) {
  const char *mode = option(argc, argv, "mode", "train");
  const char *data_path = option(argc, argv, "data", "ai/llm/build/train.bin");
  const char *valid_path = option(argc, argv, "valid", "ai/llm/build/valid.bin");
  const char *out = option(argc, argv, "out", "ai/llm/build");
  const char *resume = option(argc, argv, "resume", "");
  Config c;
  c.width = atoi(option(argc, argv, "width", "192"));
  c.heads = atoi(option(argc, argv, "heads", "6"));
  c.layers = atoi(option(argc, argv, "layers", "6"));
  c.hidden = atoi(option(argc, argv, "hidden", "768"));
  long steps = atol(option(argc, argv, "steps", "0"));
  double passes = atof(option(argc, argv, "passes", "1"));
  int batch_tokens = atoi(option(argc, argv, "batch_tokens", "1536"));
  double peak = atof(option(argc, argv, "lr", "0.0015"));
  double floor_rate = atof(option(argc, argv, "lr_floor", "0.0001"));
  long warmup = atol(option(argc, argv, "warmup", "300"));
  double decay = atof(option(argc, argv, "decay", "0.02"));
  double dropout = atof(option(argc, argv, "dropout", "0.1"));
  double ema = atof(option(argc, argv, "ema", "0.999"));
  double clip = atof(option(argc, argv, "clip", "1"));
  long eval_every = atol(option(argc, argv, "eval_every", "250"));
  int eval_limit = atoi(option(argc, argv, "eval_limit", "0"));
  uint64_t seed = strtoull(option(argc, argv, "seed", "20261201"), NULL, 10);

  Data train = load_data(data_path);
  c.vocab = train.vocab;
  c.context = train.context;

  real *p = NULL;
  if (*resume) {
    if (!load_model(resume, &c, &p)) { fprintf(stderr, "cannot read model %s\n", resume); return 1; }
    if (c.vocab != train.vocab || c.context < train.context) { fprintf(stderr, "model and data do not match\n"); return 1; }
  }
  if (c.width % c.heads) { fprintf(stderr, "width must be a multiple of heads\n"); return 1; }
  Layout L = layout(&c);
  if (!p) { p = alloc_real(L.total); init_parameters(&c, &L, p, seed); }
  const int threads = omp_get_max_threads();

  if (!strcmp(mode, "gradcheck")) {
    /* Compare the analytic gradient with central differences on a few parameters of every kind. */
    Work w = make_work(&c, &L, 1);
    int T = train.length[0] - 1;
    forward(&c, &L, p, &w, train.tokens[0], train.weights[0], T, 0);
    backward(&c, &L, p, &w, train.tokens[0], train.weights[0], T, 1.0, 0);
    uint64_t state = 7;
    double worst = 0;
    int loose = 0;
    const double step = atof(option(argc, argv, "step", "1e-5"));
    for (int probe = 0; probe < 400; probe++) {
      size_t at = (size_t)(uniform(&state) * L.total);
      if (probe < 40) at = L.token + (size_t)train.tokens[0][probe % T] * c.width + probe % c.width;
      const real saved = p[at];
      p[at] = (real)(saved + step);
      double up = forward(&c, &L, p, &w, train.tokens[0], train.weights[0], T, 0).weighted;
      p[at] = (real)(saved - step);
      double down = forward(&c, &L, p, &w, train.tokens[0], train.weights[0], T, 0).weighted;
      p[at] = saved;
      double numeric = (up - down) / (2 * step), analytic = w.grad[at];
      double error = fabs(numeric - analytic) / fmax(1e-8, fabs(numeric) + fabs(analytic));
      if (fabs(numeric) + fabs(analytic) <= 1e-7) continue;
      if (error > worst) worst = error;
      /*
       * The loss is a sum over the whole sequence, so rounding alone moves the numeric slope by about 1e-7,
       * and a step that carries a unit across the bend of its ReLU moves it further. Neither is an error in
       * the analytic gradient; the exact check is the comparison with the TypeScript model (mode=gradient).
       */
      if (fabs(numeric - analytic) > 1e-6 + 1e-3 * fabs(analytic)) loose++;
    }
    printf("{\"mode\":\"gradcheck\",\"parameters\":%zu,\"probes\":400,\"step\":%g,\"mismatches\":%d,\"worstRelativeError\":%.3e}\n", L.total, step, loose, worst);
    return loose <= 4 ? 0 : 1;
  }

  if (!strcmp(mode, "gradient")) {
    /* The analytic gradient of the mean cross-entropy of one sequence, written out for comparison. */
    Work w = make_work(&c, &L, 1);
    int index = atoi(option(argc, argv, "index", "0"));
    int T = train.length[index] - 1;
    Loss one = forward(&c, &L, p, &w, train.tokens[index], NULL, T, 0);
    backward(&c, &L, p, &w, train.tokens[index], NULL, T, 1.0 / T, 0);
    char file_path[1024];
    snprintf(file_path, sizeof(file_path), "%s/gradient.bin", out);
    FILE *file = fopen(file_path, "wb");
    for (size_t i = 0; i < L.total; i++) { double value = w.grad[i]; fwrite(&value, 8, 1, file); }
    fclose(file);
    printf("{\"mode\":\"gradient\",\"index\":%d,\"positions\":%d,\"loss\":%.12f}\n", index, T, one.plain / T);
    return 0;
  }

  Work *works = malloc(sizeof(Work) * threads);
  for (int i = 0; i < threads; i++) works[i] = make_work(&c, &L, strcmp(mode, "train") == 0);

  if (!strcmp(mode, "losses")) {
    /* Unweighted mean cross-entropy of the first sequences, for comparison with the TypeScript model. */
    int count = atoi(option(argc, argv, "count", "8"));
    printf("[");
    for (int i = 0; i < count && i < train.count; i++) {
      Loss one = forward(&c, &L, p, &works[0], train.tokens[i], NULL, train.length[i] - 1, 0);
      printf("%s%.9f", i ? "," : "", one.plain / (train.length[i] - 1));
    }
    printf("]\n");
    return 0;
  }

  Data valid = load_data(valid_path);
  if (!strcmp(mode, "eval")) {
    Loss v = evaluate(&c, &L, p, works, &valid, eval_limit);
    printf("{\"mode\":\"eval\",\"sequences\":%d,\"replyLoss\":%.5f,\"replyAccuracy\":%.5f,\"weightedLoss\":%.5f}\n",
           valid.count, v.reply / v.reply_count, (double)v.reply_correct / v.reply_count, v.weighted / v.weight);
    return 0;
  }

  /* ---- Training ---- */
  if (steps <= 0) steps = (long)(passes * train.total / batch_tokens);
  real *average = alloc_real(L.total), *m = alloc_real(L.total), *v = alloc_real(L.total), *gradient = alloc_real(L.total);
  memcpy(average, p, sizeof(real) * L.total);
  uint8_t *decays = calloc(L.total, 1);
  /* Weight matrices and embeddings are decayed; biases and normalisation gains are not. */
  memset(decays + L.token, 1, (size_t)c.vocab * c.width);
  memset(decays + L.position, 1, (size_t)c.context * c.width);
  for (int l = 0; l < c.layers; l++) {
    const LayerAt *a = &L.layer[l];
    size_t dd = (size_t)c.width * c.width, dh = (size_t)c.width * c.hidden;
    memset(decays + a->qw, 1, dd); memset(decays + a->kw, 1, dd); memset(decays + a->vw, 1, dd); memset(decays + a->ow, 1, dd);
    memset(decays + a->f1w, 1, dh); memset(decays + a->f2w, 1, dh);
  }
  int *order = malloc(sizeof(int) * train.count);
  for (int i = 0; i < train.count; i++) order[i] = i;
  uint64_t shuffle = seed ^ 0xABCDEF;
  int cursor = train.count; /* forces a shuffle before the first batch */
  int *batch = malloc(sizeof(int) * 4096);

  char path[1024];
  snprintf(path, sizeof(path), "%s/log.jsonl", out);
  FILE *log = fopen(path, *resume ? "a" : "w");
  fprintf(stderr, "parameters %zu, threads %d, sequences %d, tokens %ld, steps %ld\n", L.total, threads, train.count, train.total, steps);
  if (log) fprintf(log, "{\"event\":\"start\",\"parameters\":%zu,\"threads\":%d,\"sequences\":%d,\"tokens\":%ld,\"steps\":%ld,\"width\":%d,\"heads\":%d,\"layers\":%d,\"hidden\":%d,\"vocab\":%d,\"context\":%d,\"batchTokens\":%d,\"lr\":%g,\"decay\":%g,\"dropout\":%g,\"ema\":%g}\n",
                   L.total, threads, train.count, train.total, steps, c.width, c.heads, c.layers, c.hidden, c.vocab, c.context, batch_tokens, peak, decay, dropout, ema);

  const double started = seconds();
  double window_loss = 0, window_weight = 0, best_valid = 1e30;
  long window_tokens = 0, seen_tokens = 0;
  const double b1 = 0.9, b2 = 0.98;
  for (long step = 1; step <= steps; step++) {
    int size = 0, tokens = 0;
    double batch_weight = 0;
    while (tokens < batch_tokens && size < 4096) {
      if (cursor >= train.count) {
        for (int i = train.count - 1; i > 0; i--) { int j = (int)(uniform(&shuffle) * (i + 1)); int swap = order[i]; order[i] = order[j]; order[j] = swap; }
        cursor = 0;
      }
      int index = order[cursor++];
      batch[size++] = index;
      tokens += train.length[index] - 1;
      for (int t = 1; t < train.length[index]; t++) batch_weight += train.weights[index][t] / 100.0;
    }
    double loss_sum = 0;
#pragma omp parallel reduction(+ : loss_sum)
    {
      Work *w = &works[omp_get_thread_num()];
      memset(w->grad, 0, sizeof(real) * L.total);
#pragma omp for schedule(dynamic, 1)
      for (int i = 0; i < size; i++) {
        int index = batch[i];
        w->rng = seed * 1000003ULL + (uint64_t)step * 4099ULL + (uint64_t)index;
        Loss one = forward(&c, &L, p, w, train.tokens[index], train.weights[index], train.length[index] - 1, dropout);
        backward(&c, &L, p, w, train.tokens[index], train.weights[index], train.length[index] - 1, 1.0 / batch_weight, dropout > 0);
        loss_sum += one.weighted;
      }
    }
    double squared = 0;
#pragma omp parallel for schedule(static) reduction(+ : squared)
    for (size_t i = 0; i < L.total; i++) {
      real sum = 0;
      for (int t = 0; t < threads; t++) sum += works[t].grad[i];
      gradient[i] = sum;
      squared += (double)sum * sum;
    }
    const double norm = sqrt(squared);
    const real shrink = (real)(norm > clip ? clip / norm : 1.0);
    /* Linear warm-up, then a cosine down to the floor. */
    double rate = step <= warmup ? peak * step / warmup
                                 : floor_rate + 0.5 * (peak - floor_rate) * (1 + cos(3.141592653589793 * (double)(step - warmup) / (double)(steps - warmup > 0 ? steps - warmup : 1)));
    const double correction1 = 1 - pow(b1, (double)step), correction2 = 1 - pow(b2, (double)step);
    const real keep = (real)(1 - rate * decay);
    /* The running average starts as the weights themselves, so its early values are not biased towards the initialisation. */
    const real blend = (real)fmin(ema, (1.0 + step) / (10.0 + step));
#pragma omp parallel for schedule(static)
    for (size_t i = 0; i < L.total; i++) {
      const real g = gradient[i] * shrink;
      if (decays[i]) p[i] *= keep;
      m[i] = (real)(b1 * m[i] + (1 - b1) * g);
      v[i] = (real)(b2 * v[i] + (1 - b2) * g * g);
      p[i] -= (real)(rate * (m[i] / correction1) / (sqrt(v[i] / correction2) + 1e-8));
      average[i] = blend * average[i] + (1 - blend) * p[i];
    }
    window_loss += loss_sum; window_weight += batch_weight; window_tokens += tokens; seen_tokens += tokens;

    if (step % eval_every == 0 || step == steps) {
      Loss valid_loss = evaluate(&c, &L, average, works, &valid, eval_limit);
      const double elapsed = seconds() - started;
      const double reply = valid_loss.reply / valid_loss.reply_count;
      const double accuracy = (double)valid_loss.reply_correct / valid_loss.reply_count;
      fprintf(stderr, "step %ld/%ld  train %.4f  valid reply %.4f (acc %.3f)  lr %.5f  %.0f tok/s  %.0fs\n",
              step, steps, window_loss / window_weight, reply, accuracy, rate, seen_tokens / elapsed, elapsed);
      if (log) {
        fprintf(log, "{\"step\":%ld,\"train\":%.5f,\"validReply\":%.5f,\"validAccuracy\":%.5f,\"validWeighted\":%.5f,\"rate\":%.6f,\"gradientNorm\":%.4f,\"tokens\":%ld,\"seconds\":%.1f}\n",
                step, window_loss / window_weight, reply, accuracy, valid_loss.weighted / valid_loss.weight, rate, norm, seen_tokens, elapsed);
        fflush(log);
      }
      window_loss = 0; window_weight = 0; window_tokens = 0;
      snprintf(path, sizeof(path), "%s/last.bin", out);
      save_model(path, &c, average, L.total);
      if (reply < best_valid) {
        best_valid = reply;
        snprintf(path, sizeof(path), "%s/best.bin", out);
        save_model(path, &c, average, L.total);
      }
    }
  }
  if (log) {
    fprintf(log, "{\"event\":\"done\",\"bestValidReply\":%.5f,\"seconds\":%.1f,\"tokens\":%ld}\n", best_valid, seconds() - started, seen_tokens);
    fclose(log);
  }
  (void)window_tokens;
  return 0;
}
