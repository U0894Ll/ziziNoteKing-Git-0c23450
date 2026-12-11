# 依赖与素材

- PyMuPDF 与 MuPDF 由 Artifex 及其贡献者维护。本项目按 AGPLv3 使用，由 pip 或系统软件源安装。上游源码见 https://github.com/pymupdf/PyMuPDF 和 https://github.com/ArtifexSoftware/mupdf 。
- Python 由 Python Software Foundation 等维护，Pillow 由 Pillow 贡献者维护。源码版使用用户环境中的解释器及图像库。https://docs.python.org/3/license.html 、https://github.com/python-pillow/Pillow 。
- Windows 安装包随附 Microsoft Visual C++ 运行库（vcruntime140、msvcp140），按 Microsoft 的再分发条款提供。
- Windows 原生窗口使用 Microsoft.Web.WebView2 SDK 1.0.2365.46。构建时获取的三个 DLL 适用 [Microsoft 许可](licenses/WebView2.txt)。SDK 来源 https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.2365.46 。
- Linux OCR 通过系统安装的 Tesseract 和语言数据工作。上游 https://github.com/tesseract-ocr/tesseract 。
- PaintTool SAI 是 SYSTEMAX 的独立产品，用户自行安装。界面设计参照 Material Design 3。应用图标采用用户提供的读书人物插画。
- 随附的《滋滋笔记大王 1.2.4 图文使用教程》为本项目编写，配图取自阅读器实际界面。出厂教程位于 Pageink/sample.pdf。
