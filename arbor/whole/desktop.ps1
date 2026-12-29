# Runs a program on a Windows desktop of its own, that nobody sees and that can't take the focus: everything it starts is there as well.
# powershell -File desktop.ps1 <name of the desktop> <exe> [words...]. It ends with the program, says how often that was in front of the
# user's windows and when each program under it began and ended, and names and ends what was left running. When this script is ended,
# all of that ends with it.
param([Parameter(Mandatory)][string]$Name, [Parameter(Mandatory)][string]$Exe, [Parameter(ValueFromRemainingArguments)][string[]]$Words)
Add-Type @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class Apart {
	[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
	struct Start { public int size; public string reserved, desktop, title; public int x, y, w, h, cx, cy, fill, flags; public short show, more; public IntPtr rest, input, output, error; }
	[StructLayout(LayoutKind.Sequential)]
	struct Made { public IntPtr process, thread; public int id, threadId; }
	[DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateDesktopW(string name, IntPtr a, IntPtr b, int flags, uint rights, IntPtr c);
	[DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool CreateProcessW(string exe, StringBuilder line, IntPtr a, IntPtr b, bool inherit, uint flags, IntPtr env, string folder, ref Start start, out Made made);
	[DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObjectW(IntPtr a, string name);
	[DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int what, byte[] value, int size);
	[DllImport("kernel32.dll", SetLastError = true)] static extern bool QueryInformationJobObject(IntPtr job, int what, byte[] value, int size, IntPtr used);
	[DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
	[DllImport("kernel32.dll")] static extern uint ResumeThread(IntPtr thread);
	[DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle, uint ms);
	[DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
	[DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr window, out int id);
	[DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int rights, bool inherit, int id);
	[DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
	[DllImport("kernel32.dll")] static extern bool GetProcessTimes(IntPtr process, out long begun, out long ended, out long a, out long b);
	[DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageNameW(IntPtr process, int how, StringBuilder name, ref int size);
	[DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr process, int what, IntPtr[] value, int size, IntPtr used);
	static IntPtr job;
	static Dictionary<int, IntPtr> ours = new Dictionary<int, IntPtr>();
	// The job knows all that runs under the program, so nothing has to be started to look. A process that is held keeps its times after its end.
	static void Look() {
		HashSet<int> now = new HashSet<int>(Left());
		long begun, ended, a, b;
		foreach (int id in now) {
			if (ours.ContainsKey(id)) continue;
			IntPtr one = OpenProcess(0x1000, false, id);
			ours[id] = one;
			if (one == IntPtr.Zero) continue;
			StringBuilder name = new StringBuilder(1000); int size = name.Capacity; IntPtr[] basic = new IntPtr[6];
			QueryFullProcessImageNameW(one, 0, name, ref size); GetProcessTimes(one, out begun, out ended, out a, out b);
			NtQueryInformationProcess(one, 0, basic, 6 * IntPtr.Size, IntPtr.Zero);
			Console.WriteLine("Began: " + Unix(begun) + " " + id + " " + basic[5] + " " + System.IO.Path.GetFileName(name.ToString()));
		}
		foreach (int id in new List<int>(ours.Keys)) {
			if (now.Contains(id)) continue;
			if (ours[id] != IntPtr.Zero) { GetProcessTimes(ours[id], out begun, out ended, out a, out b); Console.WriteLine("Ended: " + Unix(ended) + " " + id); CloseHandle(ours[id]); }
			ours.Remove(id);
		}
	}
	static long Unix(long time) { return (time - 116444736000000000L) / 10000; }
	static void Must(bool ok, string what) { if (!ok) throw new Exception(what + ": " + Marshal.GetLastWin32Error()); }
	public static int Run(string desktop, string line) {
		Must(CreateDesktopW(desktop, IntPtr.Zero, IntPtr.Zero, 0, 0x10000000, IntPtr.Zero) != IntPtr.Zero, "No desktop");
		job = CreateJobObjectW(IntPtr.Zero, null);
		byte[] limits = new byte[144];
		limits[17] = 0x20; // All in it ends when nobody holds it any more.
		Must(SetInformationJobObject(job, 9, limits, limits.Length), "No job");
		Start start = new Start(); Made made;
		start.size = Marshal.SizeOf(typeof(Start)); start.desktop = "WinSta0\\" + desktop;
		Must(CreateProcessW(null, new StringBuilder(line), IntPtr.Zero, IntPtr.Zero, false, 4, IntPtr.Zero, null, ref start, out made), "Not started");
		Must(AssignProcessToJobObject(job, made.process), "Not in the job");
		ResumeThread(made.thread);
		int front = 0, id;
		while (WaitForSingleObject(made.process, 100) == 0x102) { GetWindowThreadProcessId(GetForegroundWindow(), out id); if (id == made.id) front++; Look(); }
		return front;
	}
	public static int[] Left() {
		byte[] list = new byte[8 + 8 * 1000];
		Must(QueryInformationJobObject(job, 3, list, list.Length, IntPtr.Zero), "No list");
		int[] ids = new int[BitConverter.ToInt32(list, 4)];
		for (int n = 0; n < ids.Length; n++) ids[n] = (int)BitConverter.ToInt64(list, 8 + 8 * n);
		return ids;
	}
}
'@
$line = (@($Exe) + $Words | ForEach-Object { '"' + $_ + '"' }) -join ' '
"In front: $([Apart]::Run($Name, $line))"
for ($end = (Get-Date).AddSeconds(5); [Apart]::Left().Count -and (Get-Date) -lt $end; ) { Start-Sleep -Milliseconds 100 }
foreach ($id in [Apart]::Left()) { $one = Get-CimInstance Win32_Process -Filter "ProcessId = $id"; "Left: $($one.Name) $($one.CommandLine) | $id of $($one.ParentProcessId), begun $($one.CreationDate.ToString('HH:mm:ss.fff')), $($one.ThreadCount) threads" }
