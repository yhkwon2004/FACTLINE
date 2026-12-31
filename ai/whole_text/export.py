"""Writes the taught encoder as the app runs it: public/whole-text/encoder.onnx with weights of eight bits, head.json and vocab.txt.

    python ai/whole_text/export.py ai/whole_text/build/model.safetensors [public/whole-text]

It checks what it wrote against the encoder as it was taught, and tells the size and how far the two are apart. After it, raise
`version` and `bytes` of WHOLE_TEXT in src/domain/ai/whole-text.ts, so that browsers fetch the new one.
"""
import base64, json, math, os, shutil, sys
import jax.numpy as jnp, numpy as np, onnx, onnxruntime
from onnx import TensorProto as T, helper, numpy_helper
from onnxruntime.quantization import QuantType, quantize_dynamic
from safetensors.numpy import load_file
from encoder import FOLDER, HEADS, INNER, LAYERS, WIDTH, encode, filled, pretrained

model, out = sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else 'public/whole-text'
os.makedirs(out, exist_ok=True); flat = load_file(model); word, shape = pretrained(); nodes, weights = [], []


def const(name, value): weights.append(numpy_helper.from_array(np.asarray(value), name)); return name
def op(kind, inputs, name, **settings): nodes.append(helper.make_node(kind, inputs, [name], name=name, **settings)); return name
def normed(x, name, of): return op('LayerNormalization', [x, const(name + '.scale', flat[of + '.0']), const(name + '.bias', flat[of + '.1'])], name, axis=-1, epsilon=1e-12)
def dense(x, name, of): op('MatMul', [x, const(name + '.weight', flat[of + '.0'])], name + '.product'); return op('Add', [name + '.product', const(name + '.bias', flat[of + '.1'])], name)


for name, value in {'zero': 0, 'one': 1, 'split': [0, 0, HEADS, WIDTH // HEADS], 'join': [0, 0, WIDTH], 'middle': [1, 2]}.items(): const(name, np.array(value, np.int64))
for name, value in {'root': math.sqrt(WIDTH // HEADS), 'shut': -1e4, 'whole': 1.}.items(): const(name, np.array(value, np.float32))
op('Shape', ['input_ids'], 'shape'); op('Gather', ['shape', 'one'], 'length', axis=0); op('Range', ['zero', 'length', 'one'], 'at')
op('Gather', [const('word', word), 'input_ids'], 'words'); op('Gather', [const('pos', flat['enc.pos']), 'at'], 'places'); op('Add', ['words', 'places'], 'placed'); op('Add', ['placed', const('type', flat['enc.type'][0])], 'embedded')
x = dense(normed('embedded', 'embedded.normed', 'enc.ln'), 'widened', 'enc.proj')
op('Cast', ['attention_mask'], 'there', to=T.FLOAT); op('Sub', ['whole', 'there'], 'gone'); op('Mul', ['gone', 'shut'], 'hidden'); op('Unsqueeze', ['hidden', 'middle'], 'mask')
for i in range(LAYERS):
    n, of = f'layer{i}.', f'enc.L.{i}.'
    def heads(k): dense(x, n + k, of + k); op('Reshape', [n + k, 'split'], n + k + '.split'); return op('Transpose', [n + k + '.split'], n + k + '.heads', perm=[0, 2, 3, 1] if k == 'k' else [0, 2, 1, 3])
    q, k, v = heads('q'), heads('k'), heads('v')
    op('MatMul', [q, k], n + 'product'); op('Div', [n + 'product', 'root'], n + 'scaled'); op('Add', [n + 'scaled', 'mask'], n + 'masked'); op('Softmax', [n + 'masked'], n + 'attention', axis=-1)
    op('MatMul', [n + 'attention', v], n + 'gathered'); op('Transpose', [n + 'gathered'], n + 'turned', perm=[0, 2, 1, 3]); op('Reshape', [n + 'turned', 'join'], n + 'joined')
    op('Add', [x, dense(n + 'joined', n + 'o', of + 'o')], n + 'attended'); y = normed(n + 'attended', n + 'n1', of + 'n1')
    op('Gelu', [dense(y, n + 'i', of + 'i')], n + 'bent'); op('Add', [y, dense(n + 'bent', n + 'f', of + 'f')], n + 'fed'); x = normed(n + 'fed', n + 'n2', of + 'n2')
op('Identity', [x], 'last_hidden_state')
graph = helper.make_graph(nodes, 'whole-text', [helper.make_tensor_value_info(name, T.INT64, ['text', 'piece']) for name in ('input_ids', 'attention_mask')], [helper.make_tensor_value_info('last_hidden_state', T.FLOAT, ['text', 'piece', WIDTH])], weights)
made = helper.make_model(graph, opset_imports=[helper.make_opsetid('', 20)]); made.ir_version = 9; onnx.checker.check_model(made)
full, small = f'{out}/encoder.full.onnx', f'{out}/encoder.onnx'; onnx.save(made, full)
quantize_dynamic(full, small, weight_type=QuantType.QInt8, per_channel=True, op_types_to_quantize=['MatMul', 'Gather'])

ids = np.random.default_rng(1).integers(100, 30000, (2, 90)); mask = np.ones_like(ids); mask[1, 60:] = 0
taught = np.asarray(encode(jnp.array(word), filled({'enc': shape}, flat)['enc'], jnp.array(ids), jnp.array(mask)))[mask > 0]
for path in (full, small):
    said = onnxruntime.InferenceSession(path).run(None, {'input_ids': ids, 'attention_mask': mask})[0][mask > 0]
    print(f'{os.path.basename(path)} {os.path.getsize(path) / 1e6:.1f}MB · 가장 큰 차이 {np.abs(said - taught).max():.4f} · 방향 {(said * taught).sum() / math.sqrt((said ** 2).sum() * (taught ** 2).sum()):.5f}')
os.remove(full); shutil.copy(os.path.join(FOLDER, 'vocab.txt'), f'{out}/vocab.txt')

head = {}
for name, value in flat.items():
    if not name.startswith('head.'): continue
    unit = float(np.abs(value).max() or 1) / 32767; head[name[5:]] = {'shape': list(value.shape), 'scale': unit, 'data': base64.b64encode(np.round(value / unit).astype('<i2').tobytes()).decode()}
json.dump({'width': WIDTH, 'inner': INNER, 'weights': head}, open(f'{out}/head.json', 'w'))
print('모두', sum(os.path.getsize(f'{out}/{f}') for f in ('encoder.onnx', 'head.json', 'vocab.txt')), '바이트')
