# 001: The first page

**Why.** JJ: "let's start creating it as a full size, ideally full screen page in Three.js." "Each floor is a repository. And if that's the case, then the multiple files become the objects on that floor."

**Outcome.** One full-screen page that shows who is doing what, on which file, for the sessions on this machine, without Command Bridge running.

## Acceptance

1. `python -m tni` serves the page on 127.0.0.1 with no Command Bridge involved.
2. The page fills the window at any size, with no panels.
3. One floor per repository touched, newest first, at most 6.
4. Each floor has at most 12 objects and 4 machines, whatever the repo's size.
5. Each live session is one worker, named as Herdr names it, at the object or machine of its newest touch; the file's name shows only while it is there.
6. A worker takes the ladder between floors.
7. Reading and writing look different.
8. No prompt, reply or command text reaches the page.
9. It works with Herdr absent.

## Out of scope

Talking, sub-agents, agent-to-agent messages, the asset library.
