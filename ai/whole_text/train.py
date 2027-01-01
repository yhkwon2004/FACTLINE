"""Teaches the encoder who each clause of a text is about, whom it is done to, and which of its words are names.

    node --import tsx scripts/whole-text-rows.ts ai/whole_text/build/rows.jsonl
    python ai/whole_text/train.py ai/whole_text/build/rows.jsonl ai/whole_text/build/model.safetensors [--hold=W78,W79] [--epochs=6] [--seed=1]

With --hold some writers are left out, and what is printed is how often the encoder, the act reader (rows written with --with=…) and the two
together pick the one the marks give, in clauses that name them and in clauses that leave them out. Takes about 15 minutes on four cores.
"""
import collections, json, math, random, sys, time
import jax, jax.numpy as jnp, numpy as np, optax
from safetensors.numpy import save_file
from encoder import FIXED, KINDS, encode, farness, flattened, fresh_head, judged, pretrained, tokenizer

files = [a for a in sys.argv[1:] if not a.startswith('--')]; option = dict(a[2:].split('=') for a in sys.argv[1:] if a.startswith('--'))
HELD = set(option.get('hold', '').split(',')) - {''}; EPOCHS = float(option.get('epochs', 6)); SEED = int(option.get('seed', 1)); RATE = float(option.get('rate', 1.5e-4)); PIECES = int(option.get('pieces', 2560)); NAMES = float(option.get('names', 1)); DOUBT = float(option.get('doubt', 4))
BEFORE, AFTER = 12, 4                      # how many pieces around an act go with it, as in whole-text.ts
PEOPLE, CHOICES = 20, 20                   # the most people of a text, and the most choices of a clause
SIZES = [(48, 8, 12), (80, 12, 20), (128, 18, 30), (192, 28, 44), (256, 36, 60), (384, 54, 90), (512, 72, 120)]   # pieces, clauses, places someone is named
tok = tokenizer(); SHUT = tok.token_to_id('[SEP]')


def prepared(line):
    row = json.loads(line); read = tok.encode(row['text']); ids, offsets = read.ids, read.offsets
    if len(ids) > 512: ids, offsets = ids[:511] + [SHUT], offsets[:511] + [(0, 0)]
    # The rows count as JavaScript does, in units of UTF-16; the tokenizer counts characters.
    at = [k for k, c in enumerate(row['text']) for _ in range(2 if ord(c) > 0xffff else 1)] + [len(row['text'])]

    def pieces(span):
        a, b = (at[min(x, len(at) - 1)] for x in span); found = [k for k, (x, y) in enumerate(offsets) if y > a and x < b and y > x]
        return (found[0], found[-1] + 1) if found else None
    keys = {key: k for k, key in enumerate(list(row['people'])[:PEOPLE])}
    named = [(place, keys[key]) for key, spans in row['people'].items() if key in keys for place in map(pieces, spans) if place]

    def side(choices):
        of = choices['of'][:CHOICES]
        return {'of': [keys.get(key, -1) for key, *_ in of], 'kind': [FIXED.index(kind if kind in FIXED else 'office') for _, kind, _ in of], 'here': [here for *_, here in of], 'is': choices['is'] if choices['is'] < CHOICES else -1, 'before': choices.get('before', [0.] * len(of))[:CHOICES]}
    clauses = [{'at': place, 'kind': KINDS.index(c['kind']), 'looks': c['looks'], 'aside': c['aside'], 'S': side(c['subject']), 'O': side(c['other'])} for c in row['clauses'] for place in [pieces(c['at'])] if place]
    # 0 for no name, 1 where one begins, 2 where it goes on; -1 where the reader takes something for a name that the marks do not give.
    names = [0] * len(ids)
    for spans, begins, goes_on in ((row['unsure'], -1, -1), (row['names'], 1, 2)):
        for place in map(pieces, spans):
            if place:
                for k in range(*place): names[k] = begins if k == place[0] else goes_on
    return {'by': row['by'], 'again': '이름을 바꾼 글' if 'renamed' in row else '물건과 곳을 바꾼 글' if 'swapped' in row else '', 'ids': ids, 'named': named, 'names': names, 'clauses': clauses}


def size_of(r): return next((k for k, (t, c, n) in enumerate(SIZES) if len(r['ids']) <= t and len(r['clauses']) <= c and len(r['named']) <= n), len(SIZES) - 1)


def batches(rows, pieces, shuffle=None):
    by = collections.defaultdict(list)
    for r in rows: by[size_of(r)].append(r)
    out = []
    for size, group in by.items():
        if shuffle: shuffle.shuffle(group)
        n = max(1, pieces // SIZES[size][0]); out += [(size, group[k:k + n], n) for k in range(0, len(group), n)]
    if shuffle: shuffle.shuffle(out)
    return out


def together(size, group, n):
    T, C, N = SIZES[size]; f = lambda *shape: np.zeros(shape, np.float32); i = lambda *shape: np.zeros(shape, np.int32)
    X = {'ids': i(n, T), 'mask': f(n, T), 'names': -np.ones((n, T), np.int32), 'act': f(n, C, T), 'near': f(n, C, T), 'named': f(n, N, T), 'whose': f(n, N, PEOPLE), 'far': i(n, C, N), 'kind': i(n, C), 'on': f(n, C), 'doubt': f(n, C)}
    for s in 'SO': X |= {s + 'of': -np.ones((n, C, CHOICES), np.int32), s + 'kind': i(n, C, CHOICES), s + 'here': i(n, C, CHOICES), s + 'on': f(n, C, CHOICES), s + 'is': -np.ones((n, C), np.int32)}
    for b, r in enumerate(group):
        length = min(len(r['ids']), T); X['ids'][b, :length] = r['ids'][:length]; X['mask'][b, :length] = 1; X['names'][b, :length] = r['names'][:length]
        for j, ((start, end), who) in enumerate(r['named'][:N]): X['named'][b, j, start:min(end, T)] = 1; X['whose'][b, j, who] = 1
        for k, c in enumerate(r['clauses'][:C]):
            start, end = c['at']; X['act'][b, k, start:min(end, T)] = 1; X['near'][b, k, max(0, start - BEFORE):min(end + AFTER, length)] = 1; X['kind'][b, k] = c['kind']; X['on'][b, k] = 1
            # 넘어뜨리다 by accident, 던지다 in a game: whether it is harm shows only in what is told around it, and counts for more.
            X['doubt'][b, k] = DOUBT if c['looks'] or c['kind'] < 2 else 1
            for j, ((first, _), _) in enumerate(r['named'][:N]): X['far'][b, k, j] = farness(start - first)
            for s in 'SO':
                m = len(c[s]['of']); X[s + 'is'][b, k] = c[s]['is']; X[s + 'on'][b, k, :m] = 1
                for part in ('of', 'kind', 'here'): X[s + part][b, k, :m] = c[s][part]
    return X


def loss(p, X, key):
    x = encode(WORD, p['enc'], X['ids'], X['mask'], key); total, count, out = 0., 0., {}
    for s in 'SO':
        scores, act = judged(p['head'], x, X, s); gold = jnp.maximum(X[s + 'is'], 0)[..., None]; out[s] = scores
        # Whoever a clause names is mostly settled by its particles, which the act reader knows: those it leaves out count for more.
        weight = (X[s + 'is'] >= 0) * X['on'] * jnp.where(jnp.take_along_axis(X[s + 'here'], gold, -1)[..., 0] > 0, 0.4, 1.)
        total -= (weight * jnp.take_along_axis(jax.nn.log_softmax(scores, -1), gold, -1)[..., 0]).sum(); count += weight.sum()
    out['K'] = jax.nn.log_softmax(act @ p['head']['K'][0] + p['head']['K'][1], -1)
    total -= 0.3 * (X['doubt'] * jnp.take_along_axis(out['K'], X['kind'][..., None], -1)[..., 0]).sum()
    total = total / jnp.maximum(count, 1)
    out['N'] = jax.nn.log_softmax(x @ p['head']['N'][0] + p['head']['N'][1], -1); known = (X['names'] >= 0) * X['mask']
    # Few pieces are of a name, and each of them counts for as much as four that are not.
    known = known * jnp.where(X['names'] > 0, 4., 1.); total -= NAMES * (known * jnp.take_along_axis(out['N'], jnp.maximum(X['names'], 0)[..., None], -1)[..., 0]).sum() / jnp.maximum(known.sum(), 1)
    return total, out


def tell(p, rows, name, weights=(0.3, 0.5, 0.75, 1, 1.5)):
    right = collections.Counter()
    for size, group, n in batches(rows, 2 * PIECES):
        out = jax.device_get(judge(p, together(size, group, n)))
        for b, r in enumerate(group):
            for k, c in enumerate(r['clauses'][:SIZES[size][1]]):
                if c['aside'] == 'when': continue
                harm = c['kind'] < 2; right['종류', harm, 'n'] += 1; right['종류', harm, '인코더'] += int(out['K'][b, k].argmax() == c['kind'])
                if c['looks']:
                    says = float(np.exp(out['K'][b, k, :2]).sum()); right['해치는 말', harm, 'n'] += 1
                    for least in (0.1, 0.2, 0.3, 0.5): right['해치는 말', harm, f'해로 봄 >{least}'] += int(says > least)
                for s in 'SO':
                    is_, m = c[s]['is'], len(c[s]['of'])
                    if is_ < 0 or m < 2: continue
                    where = ('주어' if s == 'S' else '상대') + (' 적힘' if c[s]['here'][is_] else ' 안 적힘'); log = lambda v: v - np.logaddexp.reduce(v); e, before = log(out[s][b, k, :m].astype(np.float64)), log(np.array(c[s]['before'], np.float64))
                    right[where, harm, 'n'] += 1; right[where, harm, '인코더'] += int(e.argmax() == is_); right[where, harm, '읽기'] += int(before.argmax() == is_)
                    for w in weights: right[where, harm, f'+{w}'] += int((before + w * e).argmax() == is_)
    for size, group, n in batches(rows, 2 * PIECES):
        out = jax.device_get(judge(p, together(size, group, n)))['N']
        for b, r in enumerate(group):
            said, names = np.exp(out[b, :len(r['ids'])]), np.array(r['names'][:SIZES[size][0]])
            for least in (0.5, 0.8, 0.9, 0.95):
                found = said[:len(names), 1] > least
                right['이름', r['again'], least, 'found'] += int((found & (names == 1)).sum()); right['이름', r['again'], least, 'wrong'] += int((found & (names != 1) & (names != -1)).sum())
            right['이름', r['again'], 'n'] += int((names == 1).sum())
    for again in ('', '이름을 바꾼 글', '물건과 곳을 바꾼 글'):
        n = right.pop(('이름', again, 'n'), 0)
        if n: print(f'  {name} 이름{" · " + again if again else ""} {n}: ' + ' · '.join(f"{least} 찾음 {100 * right[('이름', again, least, 'found')] / n:.1f} 잘못 {right[('이름', again, least, 'wrong')]}" for least in (0.5, 0.8, 0.9, 0.95)), flush=True)
    right = {k: v for k, v in right.items() if k[0] != '이름'}
    for where, harm in sorted({k[:2] for k in right}):
        n = right[where, harm, 'n']; print(f'  {name} {where}{" · 해" if harm else ""} {n}: ' + ' · '.join(f'{k[2]} {100 * v / n:.1f}' for k, v in right.items() if k[:2] == (where, harm) and k[2] != 'n'), flush=True)


rows = list(map(prepared, open(files[0], encoding='utf8').read().rstrip('\n').split('\n')))
taught, held = [r for r in rows if r['by'] not in HELD], [r for r in rows if r['by'] in HELD]
word, enc = pretrained(); WORD = jnp.array(word); p = jax.tree.map(jnp.array, {'enc': enc, 'head': fresh_head(SEED)})
steps = int(EPOCHS * len(batches(taught, PIECES))); course = lambda top: optax.warmup_cosine_decay_schedule(top / 20, top, max(1, steps // 12), steps, top / 50)
rule = optax.chain(optax.clip_by_global_norm(1.), optax.multi_transform({'enc': optax.adamw(course(RATE), weight_decay=0.01), 'head': optax.adamw(course(1e-3), weight_decay=0.01)}, {'enc': 'enc', 'head': 'head'})); state = rule.init(p)
judge = jax.jit(lambda p, X: loss(p, X, None)[1])


@jax.jit
def step(p, state, X, key):
    (value, _), g = jax.value_and_grad(loss, has_aux=True)(p, X, key); change, state = rule.update(g, state, p)
    return optax.apply_updates(p, change), state, value


print(f'글 {len(taught)}개로 가르침 · 빼 둔 글 {len(held)}개 · {steps}걸음', flush=True)
shuffle, key, begun, k, smooth = random.Random(SEED), jax.random.PRNGKey(SEED), time.time(), 0, None
while k < steps:
    for batch in batches(taught, PIECES, shuffle):
        if k >= steps: break
        key, now = jax.random.split(key); p, state, value = step(p, state, together(*batch), now); k += 1
        if k % 50 == 0: smooth = float(value) if smooth is None else 0.7 * smooth + 0.3 * float(value); print(f'{k}/{steps} 손실 {smooth:.3f} · {time.time() - begun:.0f}초', flush=True)
        if held and k % (steps // 3) == 0 and k < steps: tell(p, held, f'@{k}')
if held: tell(p, held, '끝')
save_file(flattened(jax.device_get(p)), files[1]); print(f'다 가르침 → {files[1]} · {time.time() - begun:.0f}초')
