"""Modèle ONNX minuscule pour les tests locaux (hors ligne).

Il ne fait qu'un « plan de couleurs » : moyenne des pixels sur une grille 8 x 8.
Ce n'est pas un vrai modèle de vision, mais il a la même interface que le vrai
(entrée pixel_values [1, 3, 224, 224], sortie 2D) et suffit à vérifier toute la
chaîne : prétraitement, inférence, index, recherche, interface.

Usage : python3 tools/make-test-model.py web/public/model/test-model.onnx
"""
import sys

import onnx
from onnx import TensorProto, helper

out_path = sys.argv[1] if len(sys.argv) > 1 else "web/public/model/test-model.onnx"

inp = helper.make_tensor_value_info("pixel_values", TensorProto.FLOAT, [1, 3, 224, 224])
out = helper.make_tensor_value_info("pooler_output", TensorProto.FLOAT, [1, 192])
shape = helper.make_tensor("shape", TensorProto.INT64, [2], [1, 192])

nodes = [
    helper.make_node("AveragePool", ["pixel_values"], ["pooled"], kernel_shape=[28, 28], strides=[28, 28]),
    helper.make_node("Reshape", ["pooled", "shape"], ["pooler_output"]),
]
graph = helper.make_graph(nodes, "color-layout", [inp], [out], initializer=[shape])
model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 17)])
model.ir_version = 8
onnx.checker.check_model(model)
onnx.save(model, out_path)
print(f"OK {out_path}")
