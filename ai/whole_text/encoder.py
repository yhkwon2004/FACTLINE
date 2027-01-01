"""The small Korean encoder that reads a whole text, and the head that says who each clause is about, whom it is done to and what is a name.

The encoder is KoELECTRA-small v3 (Apache-2.0, ai/MODEL-NOTICES.md), taught further by train.py. Everything runs on a CPU; what is
downloaded is the public model at a pinned revision, and no text goes anywhere.
"""
import collections, hashlib, io, json, math, os, pickle, urllib.request, zipfile
import jax, jax.numpy as jnp, numpy as np
from tokenizers import BertWordPieceTokenizer

SOURCE, REVISION = 'monologg/koelectra-small-v3-discriminator', '7488f8db0f208beff4a1f3f9bb3ed04650a89ed7'
FILES = {'pytorch_model.bin': 'cb3a73908dd25ea9f5ccac1aafc164b941339f11f3499ea6f1a08a8435bb7522', 'vocab.txt': '9f50b0a44b0272dcf78bfd7a52a0815588f69918bb87ec60b21ca235c5aa0eb4'}
FOLDER = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'models', 'koelectra-small-v3')
WIDTH, HEADS, LAYERS, EMBEDDED, INNER = 256, 4, 12, 128, 128
# Whoever is no person the text names, and the kinds of act; src/domain/ai/whole-text.ts has them in the same order.
FIXED = ['me', 'thing', 'unknown', 'none', 'office']
KINDS = ['violence', 'threat', 'payment', 'work', 'family', 'communication', 'other']
# What a piece of a word is of a name of someone's own.
NAMED = ['none', 'begins', 'goes on']


def fetch():
    """The public model's files, fetched once."""
    os.makedirs(FOLDER, exist_ok=True)
    for name in FILES:
        path = os.path.join(FOLDER, name)
        if not os.path.exists(path):
            urllib.request.urlretrieve(f'https://huggingface.co/{SOURCE}/resolve/{REVISION}/{name}', path + '.part'); os.replace(path + '.part', path)
        digest = hashlib.sha256(open(path, 'rb').read()).hexdigest()
        if digest != FILES[name]: raise SystemExit(f'{name}: not the file this was taught from ({digest})')
    return FOLDER


def tokenizer():
    return BertWordPieceTokenizer(os.path.join(fetch(), 'vocab.txt'), lowercase=False, strip_accents=False, clean_text=True, handle_chinese_chars=False)


def checkpoint(path):
    """The tensors of a PyTorch checkpoint, read without PyTorch and without running anything it holds."""
    kinds = {'FloatStorage': np.float32, 'LongStorage': np.int64, 'HalfStorage': np.float16, 'IntStorage': np.int32}
    archive = zipfile.ZipFile(path); root = archive.namelist()[0].split('/')[0]

    def rebuild(storage, offset, size, stride, *_):
        kind, key = storage; raw = np.frombuffer(archive.read(f'{root}/data/{key}'), dtype=kind)
        return np.lib.stride_tricks.as_strided(raw[offset:], shape=size, strides=[s * raw.itemsize for s in stride]).copy()

    class Reader(pickle.Unpickler):
        def find_class(self, module, name):
            if name in kinds: return kinds[name]
            if name == '_rebuild_tensor_v2': return rebuild
            if (module, name) == ('collections', 'OrderedDict'): return collections.OrderedDict
            raise pickle.UnpicklingError(f'{module}.{name}')
        def persistent_load(self, pid): return pid[1], pid[2]
    return Reader(io.BytesIO(archive.read(f'{root}/data.pkl'))).load()


def pretrained():
    """The public encoder's weights: `word` apart, as those stay as they are, and what is taught further."""
    w = {k.removeprefix('electra.'): v for k, v in checkpoint(os.path.join(fetch(), 'pytorch_model.bin')).items()}
    dense = lambda name: (w[name + '.weight'].T, w[name + '.bias']); norm = lambda name: (w[name + '.weight'], w[name + '.bias'])
    layers = [{'q': dense(f'{a}attention.self.query'), 'k': dense(f'{a}attention.self.key'), 'v': dense(f'{a}attention.self.value'), 'o': dense(f'{a}attention.output.dense'), 'n1': norm(f'{a}attention.output.LayerNorm'),
               'i': dense(f'{a}intermediate.dense'), 'f': dense(f'{a}output.dense'), 'n2': norm(f'{a}output.LayerNorm')} for a in (f'encoder.layer.{i}.' for i in range(LAYERS))]
    return w['embeddings.word_embeddings.weight'], {'pos': w['embeddings.position_embeddings.weight'], 'type': w['embeddings.token_type_embeddings.weight'][:1], 'ln': norm('embeddings.LayerNorm'), 'proj': dense('embeddings_project'), 'L': layers}


def fresh_head(seed):
    r = np.random.default_rng(seed); n = lambda *shape: r.normal(0, 0.02, shape).astype(np.float32); z = lambda *shape: np.zeros(shape, np.float32)
    side = lambda: {'f': (n(2 * WIDTH, INNER), z(INNER)), 'c': (n(WIDTH, INNER), z(INNER)), 'fix': n(len(FIXED), INNER), 'out': (n(3 * INNER, INNER), z(INNER)), 'v': n(INNER, 1), 'fb': n(2 * WIDTH, len(FIXED)), 'dist': z(16), 'here': z(2)}
    return {'S': side(), 'O': side(), 'K': (n(2 * WIDTH, len(KINDS)), z(len(KINDS))), 'N': (n(WIDTH, len(NAMED)), z(len(NAMED)))}


def normed(x, wb):
    m = x.mean(-1, keepdims=True); v = ((x - m) ** 2).mean(-1, keepdims=True)
    return (x - m) / jnp.sqrt(v + 1e-12) * wb[0] + wb[1]


def dropped(x, key, rate): return x if key is None or rate == 0 else x * jax.random.bernoulli(key, 1 - rate, x.shape) / (1 - rate)


def encode(word, p, ids, mask, key=None, rate=0.1):
    """What the encoder makes of each piece of each text."""
    B, T = ids.shape; x = dropped(normed(word[ids] + p['pos'][:T][None] + p['type'][0], p['ln']), key, rate) @ p['proj'][0] + p['proj'][1]
    shut = jnp.where(mask[:, None, None, :] > 0, 0., -1e9)
    for i, l in enumerate(p['L']):
        ks = [None] * 3 if key is None else list(jax.random.split(jax.random.fold_in(key, i), 3))
        split = lambda wb: (x @ wb[0] + wb[1]).reshape(B, T, HEADS, WIDTH // HEADS).transpose(0, 2, 1, 3)
        q, k, v = split(l['q']), split(l['k']), split(l['v'])
        a = dropped(jax.nn.softmax(q @ k.transpose(0, 1, 3, 2) / math.sqrt(WIDTH // HEADS) + shut, -1), ks[0], rate)
        x = normed(x + dropped((a @ v).transpose(0, 2, 1, 3).reshape(B, T, WIDTH) @ l['o'][0] + l['o'][1], ks[1], rate), l['n1'])
        x = normed(x + dropped(jax.nn.gelu(x @ l['i'][0] + l['i'][1], approximate=False) @ l['f'][0] + l['f'][1], ks[2], rate), l['n2'])
    return x


def pooled(x, m): return jnp.einsum('btd,bnt->bnd', x, m) / jnp.maximum(m.sum(-1, keepdims=True), 1)


def judged(h, x, X, part):
    """How likely each choice of each clause is, as its subject (S) or its other (O): the same as opinionsOf and weighedWith in whole-text.ts."""
    q = h[part]; act = jnp.concatenate([pooled(x, X['act']), pooled(x, X['near'])], -1)
    a = jnp.tanh(act @ q['f'][0] + q['f'][1]); c = jnp.tanh(pooled(x, X['named']) @ q['c'][0] + q['c'][1])
    a_ = jnp.broadcast_to(a[:, :, None, :], (*a.shape[:2], c.shape[1], INNER)); c_ = jnp.broadcast_to(c[:, None, :, :], a_.shape)
    pair = (jax.nn.gelu(jnp.concatenate([a_, c_, a_ * c_], -1) @ q['out'][0] + q['out'][1]) @ q['v'])[..., 0] + (a_ * c_).sum(-1) / math.sqrt(INNER) * 4 + q['dist'][X['far']]
    pair = jnp.where(X['named'].sum(-1)[:, None, :] > 0, pair, -1e9)
    # Someone named in several places is as likely as all of those together.
    each = jax.nn.logsumexp(pair[..., None] + jnp.where(X['whose'][:, None] > 0, 0., -1e9), 2); each = jnp.concatenate([each, jnp.full((*each.shape[:2], 1), -1e9)], -1)
    fixed = act @ q['fb'] + a @ q['fix'].T
    of, kind = X[part + 'of'], X[part + 'kind']
    said = jnp.take_along_axis(each, jnp.where(of < 0, each.shape[-1] - 1, of), -1); known = jnp.take_along_axis(fixed, kind, -1)
    score = jnp.where(kind == 0, jnp.logaddexp(known, said), jnp.where((kind == 4) & (said > -1e8), said, known)) + q['here'][X[part + 'here']]
    return jnp.where(X[part + 'on'] > 0, score, -1e9), act


def farness(pieces):
    """How far before an act a person is named, or after it, in steps."""
    if pieces >= -1: return next((k for k, most in enumerate((2, 6, 12, 24, 48, 96)) if pieces <= most), 6)
    return 8 + min(5, int(math.log2(-pieces)))


def flattened(tree, prefix=''):
    if isinstance(tree, dict): return {k: v for name, t in tree.items() for k, v in flattened(t, f'{prefix}.{name}' if prefix else name).items()}
    if isinstance(tree, (list, tuple)): return {k: v for i, t in enumerate(tree) for k, v in flattened(t, f'{prefix}.{i}').items()}
    return {prefix: np.asarray(tree, np.float32)}


def filled(tree, flat, prefix=''):
    if isinstance(tree, dict): return {name: filled(t, flat, f'{prefix}.{name}' if prefix else name) for name, t in tree.items()}
    if isinstance(tree, (list, tuple)): return type(tree)(filled(t, flat, f'{prefix}.{i}') for i, t in enumerate(tree))
    return jnp.array(flat[prefix])
