"""Fit intent centroids on frozen multilingual E5 embeddings, using authored synthetic turns."""
import json
from pathlib import Path
import numpy as np
from semantic import embed

root = Path(__file__).resolve().parent
data = json.loads((root/'data/interview-intents.json').read_text(encoding='utf8'))
labels = list(data['train'])
centers = np.stack([embed(data['train'][label]).mean(axis=0) for label in labels])
centers /= np.linalg.norm(centers, axis=1, keepdims=True)
test = [(label, text) for label in labels for text in data['test'][label]]
pred = (embed([text for _, text in test]) @ centers.T).argmax(axis=1)
correct = sum(labels[p] == row[0] for p, row in zip(pred, test))
out = dict(base='intfloat/multilingual-e5-small', labels=labels, centers=centers.round(7).tolist(),
           trainingExamples=sum(map(len, data['train'].values())), testExamples=len(test), correct=correct)
(root/'training/interview-intent-model.json').write_text(json.dumps(out, ensure_ascii=False), encoding='utf8')
print(f'Intent classification: {correct}/{len(test)} held-out synthetic turns')
