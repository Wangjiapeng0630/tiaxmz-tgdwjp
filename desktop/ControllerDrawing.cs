using System;
using System.Windows;
using System.Windows.Media;
using System.Globalization;
namespace LogicForge;

// Generic rack controller illustration. No live state or inferred wiring.
public sealed class ControllerDrawing : FrameworkElement
{
    static SolidColorBrush Paint(string s)
    {
        var brush = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#" + s)); brush.Freeze(); return brush;
    }
    protected override void OnRender(DrawingContext d)
    {
        var k = Math.Min(ActualWidth / 150, ActualHeight / 110);
        if (k <= 0) return;
        d.PushTransform(new TranslateTransform((ActualWidth - 150 * k) / 2, (ActualHeight - 110 * k) / 2));
        d.PushTransform(new ScaleTransform(k, k));
        void Box(double x, double y, double w, double h, string c, double r = 0) =>
            d.DrawRoundedRectangle(Paint(c), null, new Rect(x, y, w, h), r, r);
        void Face(string c, string path) => d.DrawGeometry(Paint(c), null, Geometry.Parse(path));
        void Label(string t, double x, double y, double size, string color)
        {
            var a = new FormattedText(t, CultureInfo.InvariantCulture, FlowDirection.LeftToRight, new Typeface("Segoe UI Semibold"), size, Paint(color), VisualTreeHelper.GetDpi(this).PixelsPerDip);
            d.DrawText(a, new Point(x, y));
        }
        Box(13, 17, 127, 86, "10253953", 5); Box(14, 19, 126, 86, "09253953", 5);
        Face("283B47", "M133,15 L140,8 140,92 133,100Z");
        Face("82939C", "M10,15 L17,8 140,8 133,15Z");
        for (int i = 0; i < 29; i++)
        {
            double x = 17 + i * 4; var p = new Pen(Paint("435662"), 1.8);
            d.DrawLine(p, new Point(x, 13), new Point(x + 3, 10));
        }
        Box(10, 14, 124, 86, "1B2F3B", 2);
        Box(11, 15, 122, 83, "485C69", 1);
        Box(12, 15, 120, 1, "83949D");
        Box(11, 24, 122, 66, "263A46");
        Box(12, 25, 120, 63, "384C59");
        for (int i = 0; i < 18; i++)
        {
            double x = 16 + 6.3 * i;
            Box(x, 17, 4.8, 5.6, "293D48", .8); Box(x + .7, 17.8, 3.6, 1.4, "172935");
            Box(x, 91, 4.8, 5.6, "273A44", .8); Box(x + .7, 95, 3.6, 1, "6A7C85");
        }
        Box(12, 25, 120, 2, "7A9098");
        Box(12, 27, 120, 14, "526875");
        Box(12, 40, 120, 1, "172D3B");
        Box(13, 42, 117, 31, "304552");
        Box(12, 74, 120, 1, "1B2E39");
        Box(12, 75, 120, 13, "506570"); Box(12, 75, 120, 1, "687E89");
        Box(12, 88, 120, 1, "20333C");
        Box(14, 28, 29, 9, "009DAB"); Label("PLC", 22, 28, 6.5, "FFFFFF");
        Label("CPU", 108, 29, 5.5, "E6F6FC");
        for (int i = 0; i < 3; i++)
        {
            Box(16, 46 + 6 * i, 3.5, 2.4, "102832", .5);
            Box(21, 46 + 6 * i, 9 + i * 2, 1.3, "93A5AC");
        }
        Box(15, 66, 24, 3, "1F3441", 1); Box(18, 66, 9, 2, "83939D");
        Box(45, 43, 31, 28, "203541", 1); Box(46, 44, 29, 26, "415765", 1);
        Box(53, 48, 16, 13, "1B303C", .5); Box(54, 49, 14, 11, "78919D");
        Box(55, 50, 12, 9, "112D3B"); Box(58, 57, 6, 3, "152935");
        for (int j = 0; j < 6; j++) Box(56 + j * 1.8, 51, .7, 2.8, "D3B77A");
        Box(54, 64, 14, 1, "92A4AA");
        for (int row = 0; row < 2; row++)
        {
            var y = 46 + 14 * row;
            for (int col = 0; col < (row == 0 ? 10 : 8); col++)
            {
                double x = 81 + 4.7 * col;
                Box(x, y, 3, 3, "172D39", .4); Box(x + .5, y + .4, 2, .8, "76939F");
                Box(x, y + 5, 2, .75, "ACBEC5");
            }
        }
        Box(15, 79, 15, 4, "273E4A", 1); Box(17, 80, 11, 1, "627886");
        Box(112, 79, 15, 4, "273E4A", 1); Box(114, 80, 11, 1, "627886");
        Box(11, 98, 122, 1, "132F3A");
        d.Pop(); d.Pop();
    }
}
