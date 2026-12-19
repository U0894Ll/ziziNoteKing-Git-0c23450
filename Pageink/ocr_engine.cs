using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Web.Script.Serialization;
using Windows.Graphics.Imaging;
using Windows.Media.Ocr;
using Windows.Storage.Streams;
using Windows.Storage;
using Windows.Foundation;

internal static class PageOcr {
    static T Wait<T>(IAsyncOperation<T> task) {
        while (task.Status == AsyncStatus.Started) System.Threading.Thread.Sleep(10);
        try { return task.GetResults(); } finally { task.Close(); }
    }
    static int Main(string[] args) {
        // Write UTF-8 straight to the standard streams. Console.OutputEncoding would need a console
        // window, which a program started hidden may not have (OCR crashed that way up to 1.2.9).
        var utf8 = new UTF8Encoding(false);
        var output = new StreamWriter(Console.OpenStandardOutput(), utf8) { AutoFlush = true };
        var error = new StreamWriter(Console.OpenStandardError(), utf8) { AutoFlush = true };
        try {
            var langs = OcrEngine.AvailableRecognizerLanguages;
            var lang = langs.FirstOrDefault(x => x.LanguageTag.StartsWith("zh", StringComparison.OrdinalIgnoreCase))
                    ?? langs.FirstOrDefault();
            if (lang == null) throw new Exception("请在 Windows 语言设置中安装中文或其他语言的 OCR 组件。");
            var engine = OcrEngine.TryCreateFromLanguage(lang);
            if (engine == null) throw new Exception("Windows 文字识别组件暂时不可用。");
            var file = Wait(StorageFile.GetFileFromPathAsync(Path.GetFullPath(args[0])));
            using (var stream = Wait(file.OpenReadAsync())) {
                var decoder = Wait(BitmapDecoder.CreateAsync(stream));
                using (var bitmap = Wait(decoder.GetSoftwareBitmapAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Ignore))) {
                    var result = Wait(engine.RecognizeAsync(bitmap));
                    var lines = new List<object>();
                    foreach (var line in result.Lines) {
                        var words = new List<object>();
                        foreach (var word in line.Words) {
                            var r = word.BoundingRect;
                            words.Add(new object[]{word.Text,r.X/bitmap.PixelWidth,r.Y/bitmap.PixelHeight,
                                (r.X+r.Width)/bitmap.PixelWidth,(r.Y+r.Height)/bitmap.PixelHeight});
                        }
                        lines.Add(words);
                    }
                    var json = new JavaScriptSerializer { MaxJsonLength = Int32.MaxValue };
                    output.Write(json.Serialize(lines));
                }
            }
            return 0;
        } catch (Exception ex) {
            error.Write(ex.GetBaseException().Message);
            return 1;
        }
    }
}
