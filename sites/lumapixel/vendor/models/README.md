# Models

## realesr-general-x4v3.onnx
Real-ESRGAN "General x4v3" (SRVGGNetCompact, 1.21 M parameters) by Xintao Wang et al.
Source weights: https://github.com/xinntao/Real-ESRGAN/releases/tag/v0.2.5.0 (realesr-general-x4v3.pth)
License: BSD-3-Clause, https://github.com/xinntao/Real-ESRGAN/blob/master/LICENSE

Converted to ONNX for LumaPixel without changes to the weights: 33 Conv + PReLU layers,
DepthToSpace(4, CRD) and a nearest ×4 skip connection. Input `input` float32 [1,3,H,W] in 0–1,
output `output` float32 [1,3,4H,4W]. Any H and W.
