// Asks the spelling checker that comes with Windows. `spelling.ts` starts it in Windows' own PowerShell and keeps it while a page is open.
// Its first line has the languages, the user's own first. Then a line for each question, with tabs between its parts:
//   wrong, language, words...   those of them that are wrong
//   meant, language, word       what may be meant by it, the likeliest first
//   add, language, word         into the user's dictionary, which every program asks that uses this checker
// What fails is a line that begins with "!". It ends when nobody can ask any more. For the C# of .NET 4: 5.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32;

[ComImport, Guid("B7C82D61-FBE8-4B47-9B27-6C0D2E0DE0A3"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IWrong { }

[ComImport, Guid("803E3BD4-2828-4410-8290-418D1D73C762"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IWrongs { [PreserveSig] int Next(out IWrong one); }

[ComImport, Guid("00000101-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface ITexts { [PreserveSig] int Next(uint most, [MarshalAs(UnmanagedType.LPWStr)] out string one, out uint got); }

[ComImport, Guid("B6FD0B71-E2BC-4653-8D05-F197E412770B"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IChecker {
	[return: MarshalAs(UnmanagedType.LPWStr)] string Language();
	IWrongs Check([MarshalAs(UnmanagedType.LPWStr)] string text);
	ITexts Suggest([MarshalAs(UnmanagedType.LPWStr)] string word);
	void Add([MarshalAs(UnmanagedType.LPWStr)] string word);
}

[ComImport, Guid("8E018A9D-2415-4677-BF08-794EA61F94BB"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface ICheckers {
	ITexts Languages();
	[return: MarshalAs(UnmanagedType.Bool)] bool Has([MarshalAs(UnmanagedType.LPWStr)] string language);
	IChecker Of([MarshalAs(UnmanagedType.LPWStr)] string language);
}

public static class ArborSpelling {
	static IEnumerable<string> All(ITexts texts) {
		string one;
		uint got;
		while (texts.Next(1, out one, out got) == 0) yield return one;
	}

	static object Setting(string key, string name) { return Registry.GetValue(@"HKEY_CURRENT_USER\" + key, name, null); }

	static IEnumerable<string> Answer(string what, string[] words, IChecker checker) {
		if (what == "add") foreach (var word in words) checker.Add(word);
		if (what == "meant") return All(checker.Suggest(words[0])).Where(one => one != words[0]).Take(5);
		// The user has a switch for all programs: "Highlight misspelled words".
		if (what != "wrong" || 0.Equals(Setting(@"Software\Microsoft\TabletTip\1.7", "EnableSpellchecking"))) return new string[0];
		IWrong wrong;
		return words.Where(word => checker.Check(word).Next(out wrong) == 0);
	}

	public static void Run() {
		var utf8 = new UTF8Encoding(false);
		var questions = new StreamReader(Console.OpenStandardInput(), utf8);
		var answers = new StreamWriter(Console.OpenStandardOutput(), utf8) { AutoFlush = true };
		var checkers = (ICheckers)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("7AB36653-1796-484B-BDFA-E74F1DB7C1DC")));
		var own = Setting(@"Control Panel\International\User Profile", "Languages") as string[] ?? new string[0];
		var languages = new[] { System.Globalization.CultureInfo.CurrentUICulture.Name }.Concat(own).Concat(new[] { "en-US" });
		answers.WriteLine(string.Join("\t", languages.Where(one => one != "" && checkers.Has(one)).Concat(All(checkers.Languages())).Distinct()));
		var open = new Dictionary<string, IChecker>();
		for (string line; (line = questions.ReadLine()) != null;) {
			var asked = line.Split('\t');
			try {
				if (!open.ContainsKey(asked[1])) open[asked[1]] = checkers.Of(asked[1]);
				answers.WriteLine(string.Join("\t", Answer(asked[0], asked.Skip(2).ToArray(), open[asked[1]])));
			} catch (Exception error) {
				answers.WriteLine("!" + error.Message.Replace("\r", "").Replace("\n", " "));
			}
		}
	}
}
