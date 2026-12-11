# 滋滋笔记大王ziziNoteKing✍

这是一款主打手写记笔记的软件，特点是能调用SAI2进行笔记，然后在pdf里面保存更改，对数位板用户非常友好，完美符合我对数字化办公的想象，同时也主打高度自定义，主要是由gpt6.2astra制作的，也是我第一个vibe coding作品，算是我的奇思妙想中诞生的，既然SAI2写字批改那么方便，为何不把它做进一个阅读器里呢，于是便有了这个项目，也的确在学习中方便了我好多。这里也集成了许多其他的阅读器功能。第一次在GitHub上公开源代码，如有不当之处，还望指出。


## 主界面/书架界面

<img width="1080" height="686" alt="image" src="https://github.com/user-attachments/assets/40fa7523-5ab3-4b77-a585-25351b69d400" />
可以在设置里面改背景图片，可以调整透明度


## 阅读界面

<img width="1080" height="681" alt="image" src="https://github.com/user-attachments/assets/498c9969-07f2-4c9b-8768-dc472ac1a8c0" />



## 调用SAI2

<img width="576" height="408" alt="image" src="https://github.com/user-attachments/assets/f9606921-18b7-4662-9257-3cf7f0021061" />
填写SAI2路径
<img width="769" height="402" alt="image" src="https://github.com/user-attachments/assets/ffb8ef6f-5e48-40e2-b15c-23195e5ba27a" />
转移到SAI2，进行笔记，后按ctrl + s直接保存到pdf里


## 操作

- 右上角设置可管理书架文件夹、背景透明度、翻页方式和批注工具位置。
- 轻按 Alt 前进一页。按住空格拖动页面。Ctrl 加滚轮缩放书页。
- 「网站」默认打开 GitHub。在设置中填入 HTTPS 地址即可增加一个网站，清空后移除。
- 图书、OCR 缓存与笔记保存在当前用户的数据目录。可通过 `PAGEINK_DATA` 指定其他目录。
- 空格键可以切换抓手工具



## 安装方法
见release页

### 构建安装包
推送到 main 后，GitHub Actions 会自动打包 Windows 安装包和 Linux deb，连同对应源码发布到 Release 页面。

在 Windows 上手动打包：双击项目文件夹里的「一键打包Windows安装包.bat」，它会自动安装缺少的 Python 3.12，并依次运行 `tools/build-windows.ps1`、`tools/prepare-windows-runtime.ps1` 和 `packaging/build_windows.py`。安装包会生成在 installers 目录中。发布安装包时同时提供对应源码。


### Debian / Ubuntu 运行
sudo apt install python3-fitz python3-pil tesseract-ocr tesseract-ocr-chi-sim tesseract-ocr-eng xdg-utils zenity
python3 Pageink/reader.py
也可在项目根目录运行 python3 tools/build_deb.py 生成 Debian 包。Linux 下使用系统关联的 PSD 编辑器。

## 许可

项目源代码与随附自制示例采用 GNU AGPL 第 3 版（AGPL-3.0-only）。许可全文见 [LICENSE](LICENSE)，依赖及素材说明见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
