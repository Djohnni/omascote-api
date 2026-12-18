"""One-time export of the locally cached person segmenter for the Windows renderer."""
from pathlib import Path
import os

os.environ.update(OMP_NUM_THREADS="3", MKL_NUM_THREADS="3", OPENBLAS_NUM_THREADS="1")
import torch
from torchvision.models.segmentation import deeplabv3_mobilenet_v3_large

torch.set_num_threads(3)
torch.set_num_interop_threads(1)
model_file = Path(torch.hub.get_dir()) / 'checkpoints' / 'deeplabv3_mobilenet_v3_large-fc3c493d.pth'
model = deeplabv3_mobilenet_v3_large(weights=None,weights_backbone=None,num_classes=21,aux_loss=True)
model.load_state_dict(torch.load(model_file,map_location='cpu',weights_only=True))
model.eval()
class Human(torch.nn.Module):
    def __init__(self):
        super().__init__()
        self.network=model
    def forward(self,x):
        return self.network(x)['out'].softmax(1)[:,15:16]
with torch.inference_mode():
    torch.onnx.export(Human().eval(),torch.zeros((1,3,768,432)),str(Path(__file__).with_name('person.onnx')),input_names=['rgb'],output_names=['person'],opset_version=17,dynamo=False)
