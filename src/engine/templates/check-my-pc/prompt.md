Check this PC and help me make it better: find what slows it down, what isn't healthy and what is missing for coding, then fix what I approve.

1. Read `GUIDE.md` in this folder. It says what each row means, how each thing is fixed and undone, and what you never do.
2. Run `powershell -NoProfile -ExecutionPolicy Bypass -File look.ps1`. It only looks, and takes up to a minute. What it finds goes to the model of this session, so also to its provider if that isn't on my own PC, and nowhere else.
3. Tell me in one or two sentences how the PC is. Then show one table of what is worth changing, the most useful first: the row's code, what is wrong, what you would do, whether it needs an administrator. Say what is optional. Leave out what is fine.
4. Ask me which of them to fix: all, some by their codes, or none. Change nothing before I answer.
5. Fix them one at a time. When one fails, say so with its message and go on with the next.
6. Run `look.ps1` again and show before and after, how each change is undone, and what I have to do myself, such as a restart.
