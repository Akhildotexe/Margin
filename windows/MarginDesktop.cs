// .NET Framework desktop integration. All user and OAuth text arrives over stdin.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.Linq;
using System.Management;
using System.Speech.Synthesis;
using System.Text;
using System.Web;

internal static class MarginDesktop
{
    private static int SignIn(bool check)
    {
        string value = Console.In.ReadToEnd();
        Uri uri;
        if (value.Length > 8192 || !value.StartsWith("https://auth.openai.com/oauth/authorize?", StringComparison.Ordinal)
            || value.Any(Char.IsWhiteSpace) || value.Any(Char.IsControl) || value.Contains("#")
            || !Uri.TryCreate(value, UriKind.Absolute, out uri)) return 1;
        var query = HttpUtility.ParseQueryString(uri.Query);
        foreach (var key in new [] { "client_id", "state", "code_challenge", "code_challenge_method", "response_type", "redirect_uri" })
        {
            var values = query.GetValues(key);
            if (values == null || values.Length != 1 || String.IsNullOrWhiteSpace(values[0])) return 1;
        }
        if (query["code_challenge_method"] != "S256" || query["response_type"] != "code"
            || query["redirect_uri"] != "http://localhost:1455/auth/callback") return 1;
        if (!check) Process.Start(new ProcessStartInfo(value) { UseShellExecute = true });
        return 0;
    }

    private static void Gpu()
    {
        // Windows reports an engine counter per process. Sum by adapter and engine,
        // then display the busiest engine. A machine without counters reports no value.
        var engines = new Dictionary<string, double>();
        using (var query = new ManagementObjectSearcher("SELECT Name, UtilizationPercentage FROM Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine"))
        using (var results = query.Get())
        {
            foreach (ManagementObject item in results)
            using (item)
            {
                var name = Convert.ToString(item["Name"]);
                var pos = name.IndexOf("luid_", StringComparison.OrdinalIgnoreCase);
                if (pos < 0 || item["UtilizationPercentage"] == null) continue;
                var engine = name.Substring(pos);
                double current;
                engines.TryGetValue(engine, out current);
                engines[engine] = current + Convert.ToDouble(item["UtilizationPercentage"]);
            }
        }
        if (engines.Count > 0) Console.Write(Math.Min(100, engines.Values.Max()).ToString(CultureInfo.InvariantCulture));
    }

    private static int Main(string[] args)
    {
        try
        {
            Console.InputEncoding = new UTF8Encoding(false);
            if (args.Length != 1) return 1;
            switch (args[0])
            {
                case "signin": return SignIn(false);
                case "check-signin": return SignIn(true);
                case "speak":
                case "check-speech":
                    using (var voice = new SpeechSynthesizer())
                    {
                        if (args[0] == "check-speech") voice.SetOutputToNull();
                        voice.Speak(Console.In.ReadToEnd());
                    }
                    return 0;
                case "gpu": Gpu(); return 0;
                default: return 1;
            }
        }
        catch { return 2; }
    }
}
