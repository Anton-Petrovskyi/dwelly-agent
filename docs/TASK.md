AI Build Session — what to expect and what to prepare
Hello. Ahead of you is an AI Build Session: 60 minutes in which you connect your agent to a live simulation of our world, and we then go through with you how it is built.
This is not an algorithms interview, and it is not a test of how fast you can read our API docs. We are hiring someone who builds agentic systems and can explain why they are built the way they are — so that is exactly what we look at.

How it works
The interview has two parts, and the first one happens at home.
Part 1 — preparation. You get the task now, with this email, and you arrive at the session with your own code and your own working environment.
Part 2 — the session (60 minutes, screen shared). We hand you a token to the live world, your agent starts working for real, we give you a requirement that was not in the brief, and we go through your solution with you.
We are deliberately not hiding the task from you. Watching someone write a REST client against an unfamiliar spec is not interesting to us — it is not the job we are hiring for. What is interesting is what you build when you have had time to think, and how it behaves when it meets a live world.
Come prepared. Part 2 is hard without preparation: arriving cold, you will spend the session doing work you could have done at home, and there will be little left to talk about. We strongly recommend turning up with something that runs.

What we are actually assessing
Three things. A working agent matters, but it is not the whole assessment.
How well you solve the case. We look at how far your agent gets and the quality of the decisions it makes in the live world: what it understands, what it acts on, what it leaves alone, and how effectively it moves the situation forward. We do not expect everything to work first time; how you respond when it does not is part of the signal.
The harness around your solution. We look at how you know the system is working: the tests and evals you choose, the traces and observability you build, and the feedback loops you use to find and fix failures. We also look at how your coding agents or other agents contributed — how you briefed them, what you inspected, and how you verified their work. Your rules, agent configs, subagents, custom commands and other harness artifacts are part of the result, not scaffolding: do not clean them up before showing us.
Your technical depth and ownership. We look at how well you understand the system you built: its architecture, state, dependencies, boundaries and trade-offs; why you made those choices; where the design is weak; and what you would change after seeing it operate. A solution assembled from one prompt, with no account of why it is built that way, does not land well. Rough edges you can explain beat polish you cannot.

Part 1 — preparation
The task
Dwelly manages rented homes. When something breaks in a flat, a conversation starts: the tenant describes the problem (usually vaguely), the landlord wants to control what it costs, and a contractor has to be found, agreed with, and seen through to the fix. Today a property manager does all of that by hand.
Build an AI agent — a service — that takes over that work:
read incoming messages;
understand the problem and judge how urgent it is;
create a maintenance case through our API;
pick a suitable contractor and agree the work;
keep the tenant and the landlord informed.
This is a ladder, not a checklist. How far you get depends on your decisions, and we do not expect all five rungs.
The full API reference, every endpoint with examples, and the OpenAPI spec are at the link attached to this email. Feed the spec to your tools: it is generated from the same schemas the world validates requests with, so it cannot drift from what actually happens.
Read the archive. Fifteen closed cases from the past year — the full correspondence, how each was classified and why, which contractor was chosen, what it cost, how it ended. It is the closest thing to an answer key we give you: the priority scale, the trade choices and the shape of a good handover are all visible in it. An agent that never opens it is guessing.
You do not need a token for it. Like the OpenAPI spec, it is open — GET /history.json at the base URL in the link — so you can read it today. Inside your agent, use the token-bound GET /history/cases; the body is identical.
https://167.172.96.156.sslip.io/openapi.json
https://167.172.96.156.sslip.io/history.json
Stack — a requirement, not a preference
Node.js and TypeScript. This is not a suggestion and there is no alternative track: our production runs on TypeScript.
If TypeScript is already your daily stack — good, use the tools you know. If you have come from Python, close that gap before the session; we would rather see how you got up to speed than hear that you have always written it. Work it out yourself, with a coding agent, however you like.
We do not score volume. A small repository whose decisions you can defend beats a large one you cannot.

Part 2 — the session
60 minutes, screen shared throughout. You connect your agent to the live world, work through what happens, and review the solution with us. The order and time spent on each part depend on the run rather than on a fixed timetable.
A few things worth knowing in advance.
The world will get in your way. Not in a broken way — in a realistic one. People write the wrong thing, change their minds, go quiet, send you something odd. Some of that we set off by hand during the session. It is not a trap: if your agent survives it, we will see that; if it does not, we will look at why together.
Use your normal coding-agent workflow for any change. Let us see how you brief the coding agent, what context you give it, how you inspect what comes back, and how you verify the result. We do not score the number of agents: one well-directed agent is better evidence than several unnecessary subagents.
We will ask you to show why your agent decided what it decided — from your own traces and logs, not from memory.
The world can be reset. If your agent has tied itself in knots, or you want a clean run once the plumbing works, just ask and we will reset the simulation. You get a fresh world and a new token, nothing you have built is lost, and asking costs you nothing in the assessment. There is no penalty for a messy first attempt — we would rather see the second one.
Questions are free. Ask us like colleagues, at any point. That part is not assessed.

What we do not expect
Production quality. This is a focused interview exercise, not a production delivery.
All five rungs of the ladder. Half of it with clear reasoning beats all of it held together with tape.
That everything works first time against the live world. It usually does not — what you do next is the interesting part.

Technical checklist
Laptop with a working Node.js + TypeScript environment and git.
Model access: your own subscriptions and keys are fine.
Your machine can reach external HTTPS APIs (not a locked-down corporate laptop behind a restrictive VPN).
Zoom/Meet and screen sharing working.
