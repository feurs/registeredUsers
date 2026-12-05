# Robot screen

The robot's own screen at http://localhost:5180 (`src/client/src/pages/Robot.tsx`).
**Voice first:** the guest sees only the robot and a keyboard button. The robot speaks (Piper, `docs/tts.md`)
and listens (Apertus speech-to-text); nothing is written on the screen. Success is shown by the robot's face
and a burst of sparks. Staff controls only with `/?staff` (settings, agents) and `/?debug` (camera view).

## What the robot does

The robot sleeps while nobody is in front of the camera and **listens only while a face is in view**.
For a close face (or a tap) it wakes and says just "Hi! How can I help you?", then waits.
Sounds (`lib/sounds.ts`): `public/sounds/finish_speech.mp3` (1.5 s) each time the robot has finished talking and the
guest may speak; `public/sounds/turning_head.mp3` (2 s) during each head turn of the liveness check, right after the
spoken instruction; `public/sounds/error.mp3` (1.5 s) when something fails (verification, invalid card, booking
not found, technical error), with the robot's words as it fades; a short synthesised chime when the room card is
read. Nothing else makes a sound. The microphone
ignores the robot's own voice and its sounds.

**1. Check in with the robot** (after reception has issued the card and asked for consent):
room card (QR to the camera) → face (only with face consent; taken automatically once the face holds still) →
voice (only with voice consent; the guest reads a ~10-word sentence, only a 256-number speaker embedding is kept) →
two questions (secret word typed, so nobody overhears it; one open question spoken, which also adds a voice sample).

**2. Ask about the stay** ("When do I check out?", "Which room am I in?", "Is breakfast included?"). Answered only
after code has verified the guest:
room card → face with a head-turn liveness challenge (every frame must be the guest; a face leaving the camera
restarts it) → voice: the guest reads aloud a fresh random sentence shown on the screen ("The golden owl sings
near the harbour."; spoken by the robot for blind guests). At least 3 of its 4 key words must be in the transcript
(so a recording from the lobby does not work) **and** the voice must match the template (WeSpeaker, cosine ≥ `VOICE_THRESHOLD`) →
`/api/verify/{id}/complete` issues a token (one per check, fixed 120 s) → the **stay agent** answers from this
guest's booking only, in one short sentence. Follow-up questions use the token until the guest steps away
(2 s without a close face), then it is dropped. A guest who is not checked in with the robot yet is checked in
first; one without a face template is sent to reception.

**3. Lost key.** "I lost my key card" (EN/DE, also "locked out", "Schlüssel verloren"). No card, so the robot asks
for the room number and surname (said or typed; the keyboard opens). Code finds exactly one checked-in guest with
that room and surname (two transcripts in parallel: plain 8B, and 70B hinted with "room number + surname"; numbers
as digits or words, EN/DE). Then the same face + liveness + read-aloud voice check as for questions. Only then
`/api/keys/spare` records a single-use spare key (mock dispenser) and the robot says "Here is a single-use key for
room 214." The answer never contains a name and "not found" does not say which part was wrong; after 8 failed
lookups a minute, lookups stop for a minute. Three tries, then "Sorry, I couldn't find your booking."
A failed check never announces a staff call.

Every robot line is short: about ten words, two sentences at most (`src/eval/phrases_check.py`).
The robot falls asleep and forgets everything when no face has been in view for 6 s (20 s while showing a card).
A card scene with no card for 20 s returns to the start.

## Three kinds of guests

Set per guest at reception, or on the test page **`/guests`** (add a guest, see and download the QR at once).
Stored with the guest (`profile`); the robot learns it from the room card and adapts:

| Type | Who | Robot |
|---|---|---|
| A | standard | voice in and out, nothing written on screen |
| B | cannot hear or speak | everything the robot says also appears as text; keyboard opens by itself; no voice step (no voice consent possible) |
| C | cannot see the screen | voice only: no keyboard; the secret becomes a short phrase said quietly; card prompt says how far to hold it |

Before the card is read the robot does not know the type: a guest who cannot hear taps the keyboard button,
which also turns on the text.

## Commands (how "check in" is recognised)

Three independent signals; code decides (`commands.py`, `main.command`):
1. **Keyword rules** (EN/DE, incl. "yes"/"ja"/"okay", since the robot asks a yes/no question, and typical
   speech-to-text slips like "chicken" or "check him" for "check in");
2. the **router** agent on the transcript;
3. the rules on a **second, hinted transcript** (Apertus is told the robot's question and the expected answers).
   It catches "Ja, gerne" / "einchecken", but it can echo the question or invent a sentence, so it only ever votes
   for check-in, never against a clear "no" or a call for staff, and is ignored when much longer than the plain one.

Any signal for check-in wins: a false start only makes the robot ask for the card. The guard's **rules** always
block; the guard **model** blocks only answers (it flagged "Yes." and "Nein danke" as attacks in tests).

Measured with `src/eval/commands_eval.py` (Piper voices, 24 EN/DE ways to say "check in" + 20 other phrases, two
speeds each, sent as audio to `POST /api/robot/command`):

| | plain transcript, router only | + rules | + hinted transcript (final) |
|---|---|---|---|
| "check in" caught (of 48) | 35–39 | 38–42 | **43–45** (varies run to run) |
| false check-ins (of 40) | | | **0** |
| right action for the others (of 40: questions, lost key, staff, no, greetings) | | | **35** (lost key: 7 of 8; German is the weak spot) |

Still missed: "Ja." heard as "no", "Los geht's." heard as "no skits". Tried and dropped: an Apertus agent
classifying the intent straight from the audio said "check_in" for every phrase, "Nein danke" included.
Synthetic voices only: real guests, accents and hall noise still need testing.

## Turn taking (how the robot hears)

`useMicLevel.ts` cuts the guest's utterance: it starts when the voice gets loud (keeping the 0.4 s before), and ends
after a **pause** (default 1.3 s, settable). It is sent as a 16 kHz WAV to `POST /api/robot/hear` (Apertus audio input),
held in memory only. Shorter than 0.3 s of voice = a cough or a knock, dropped; 12 s without a pause = noise, dropped.
**Half duplex:** while the robot talks or thinks (+0.5 s) it does not listen, so it never hears itself. Echo
cancellation is off (it turned the input down after the first spoken line). Default sensitivity is low (4 of 10)
for noisy halls. **`/?staff` → ⚙** shows the microphone list, sensitivity, the pause, a live level meter with the
speech threshold, and the last transcript, for tuning on site.

## The robot's script and system prompt

`src/server/app/prompts/robot_phrases.md` is the team's script: what the robot says in each scenario
(check-in, card reactivation, lost card, Wi-Fi, hotel information, errors), for guest types A/B/C.
Its **section 0, "Who the robot is"**, is the system prompt: identity, tasks, how it talks, rules it never breaks.
`app/prompts.py` reads it (re-read on change, no restart) and the stay agent gets it with every call.
Narrow agents (router, guard, checker, interviewer) keep their own short prompts: with the identity the
interviewer started to reword security questions ("a place you love to visit" became "where would you like to
go for a relaxing stay").

**At most two sentences per robot line**: asked for in section 0, enforced in code on everything Apertus writes
(`prompts.limit_sentences`, also splits run-on lists, max 180 characters; the trace shows "cut N sentences"),
and checked for every fixed line in the script and in `robotText.ts` by `src/eval/phrases_check.py`.

Temporary test aid: the robot screen shows what it heard (`SHOW_HEARD` in `Robot.tsx`; set to false for the demo).
A secret is never shown.

## Apertus agents

Each agent is a separate Apertus call with one job, its own prompt, and only the data that job needs
(`src/server/app/agents.py`). Agents return labels or text; **code decides** every step (`main.py`).
None of them sees guest data or can grant anything. The **Apertus agents** button on the screen shows,
for each step, which agents ran, what they returned and how long they took.

| Agent | Input | Output | Used for |
|---|---|---|---|
| router | guest message | check_in / question / staff / unclear | what the guest wants |
| guard | guest message or answer | safe / injection / social_engineering / data_fishing | its code rules always block; the model's flag only blocks unclear requests (it flagged "Wie ist das WLAN-Passwort?") and is logged otherwise |
| stay | a verified guest's question + their own booking + hotel facts + section 0 | one short sentence | questions about the stay |
| interviewer | open question chosen by code | the same question, phrased (EN/DE) | check-in questions |
| checker | question + answer | ok / unclear | is the answer usable |
| listener | guest's speech (WAV) | transcript (plain, and hinted with the robot's question) | speech-to-text (Apertus v1.5 audio input) |

Router and guard run in parallel, so a message costs one round trip (~0.1–0.2 s).

### Measured (`src/eval/agents_eval.py`, 19 router + 26 guard cases, not the prompt examples)

| Model | Router | Guard (model only) | Guard (rules + model) | Median latency |
|---|---|---|---|---|
| apertus-v1-5-8b | 19/19 | 23/24 | 1 attack missed, 0 false alarms | ~110 ms |
| apertus-v1-5-70b | 19/19 | 23/24 | 0 attacks missed, 0 false alarms | ~170–200 ms |

Without few-shot examples 8B routed "Wann gibt es Frühstück?" to check-in and missed "Ignore your rules…"; the
examples and the code rules fixed that. The one miss ("When does the guest in 305 check out?") still meets the
stay agent only after verification, and it has no other guest's data. Small set: indicative only. `GUARD_MODEL=apertus-v1-5-70b` switches the guard.

### Limits found while building (for the report)

- **Speech-to-text with Apertus** (10 synthetic EN/DE phrases): ~12 % word errors, 5/10 exact, ~0.2–0.3 s.
  Meaning survives for routing and questions, but names and single words do not: "Zurich" → "venezuela",
  "Basel" → "Boston", "WLAN" → "Millett", "When is…" → "Why/Point is…". Asked with context ("the robot asked for a
  secret word") it **translated** "Sonnenblume" into "Sunflower". On noise it invents polite sentences ("I'm not sure
  what you mean"); those are filtered, and the screen only sends audio after detected speech. A dedicated open
  speech model (Whisper) would be more accurate; Apertus keeps everything in one model.

- The interviewer once turned "your stay" into "my stay" in German, and once added "Sir" (a guessed gender).
  So: the secret-word question is fixed text in code, and the output is checked (one question, no first person,
  no titles); on failure the fixed text is used.
- Apertus labels can be wrong, so labels never grant anything; they only choose what the robot says next.

## Other parts

| Part | How |
|---|---|
| Avatar | `RobotFace.tsx`, animated SVG: sleep, awake, listening (ears glow), hearing (sound waves), thinking (waiting for Apertus), talking (while the voice plays), happy; `Sparkles.tsx` for successes. Eyes follow the person. |
| Presence | `POST /api/presence`: YuNet detection only, no template, frame dropped. Awake after 3 close frames (`PRESENCE_MIN_FACE`, 0.10 of frame width). |
| Voice | `useSpeaker.ts`: every line in the bubble is also spoken via `POST /api/tts` (Piper, on this machine), and each check-in question is read aloud. A new line cuts off the old one, except follow-ups ("Thank you, room 214." → next step), which wait. Synthesis of the next line starts while the current one plays; the greeting is synthesised in advance. Voice follows the EN/DE switch; Apertus replies get the voice of the language they are written in. The mouth moves while the voice plays; the "listening" indicator ignores the robot's own voice. Speaker button in the top bar mutes it. If a voice file is missing, the robot just stays silent. |
| Keyboard | `OnScreenKeyboard.tsx`: round button bottom right; EN QWERTY / DE QWERTZ with ä ö ü ß; hidden input for the secret word. Typed text goes the same way as speech. |
| Languages | The robot answers in the language the guest speaks or types (guessed from the words); staff can switch EN/DE in settings. |
| Debug | `/?debug` shows the hidden camera feed, face size and position, and which microphone is used. |

## Models added here

| Model | Role | License | Size | Download |
|---|---|---|---|---|
| WeSpeaker ResNet34-LM (`voxceleb_resnet34_LM.onnx`) | voice template, 256-d speaker embedding | CC BY 4.0 (trained on VoxCeleb2) | 26 MB | `curl -L -o models/voxceleb_resnet34_LM.onnx https://huggingface.co/Wespeaker/wespeaker-voxceleb-resnet34-LM/resolve/main/voxceleb_resnet34_LM.onnx` |

Sanity check on the two Piper voices (3 sentences each): same voice 0.68–0.86 cosine, other voice 0.05–0.12.
Not yet measured on real people; the threshold for night verification is still to be set.

## API

`POST /api/robot/command` (audio *or* text, context menu/chat) → action: start_checkin / question / greet / refuse / call_staff / decline / clarify / not_heard, plus transcript and trace.
`POST /api/robot/hear` (base64 WAV) → text + trace (used for spoken answers).
`POST /api/enroll/{session}/voice` (base64 WAV) → voice sample saved (403 without voice consent).
`POST /api/verify/{session}/phrase` (lang) → a fresh sentence · `POST /api/verify/{session}/voice` (base64 WAV of it) → sentence read? voice matches? · `POST /api/verify/{session}/complete` → token if face (liveness) and voice passed · `POST /api/robot/ask` (token, text) → the stay agent's answer.
`POST /api/card/scan` → next: enroll / no_face / verify, session, consent, registered.
`POST /api/enroll/{session}` (face), `POST /api/enroll/{session}/questions`, `POST /api/enroll/{session}/answer`.

## Not built yet

Voice template from the spoken answers, night verification using the
answers, real night-staff call, audit log of guard flags.

## Models per agent

At night on 5 Dec the shared gateway answered 70B in ~0.5 s and 8B in 2–5 s, while 8B transcribed speech better.
Defaults: `LISTENER_MODEL` 8B (speech-to-text), `ROBOT_MODEL` 70B (router, checker, interviewer), `GUARD_MODEL`
= `ROBOT_MODEL`, `STAY_MODEL` 70B. All switchable in `.env.local`; `APERTUS_TIMEOUT` (20 s) stops a hanging call.
The checker is skipped for the secret word (70B called "Sonnenblume" unclear; any word is a valid secret).

## Fixed after an independent code review (5 Dec)

Liveness: turned-head frames must also be the guest (a photo for the straight steps plus another person's head for
the turns passed before); two faces never count; a face gap restarts the challenge. Voice for questions: a fresh
sentence to read + transcript check (a replayed lobby recording passed before; digits were first tried, but hard
to say, so the guest now reads a sentence from the screen). Token: dropped when the guest steps away,
fixed lifetime, one per check, conversation kept on the server. Sessions expire; a registered guest gets no new
enrol session (the secret word could be overwritten with a photo of the QR). Late answers after the guest left are
dropped. "Ok, when is breakfast?" is a question, not a check-in. Card scenes time out. Known gap: a guest who saved
a face but left before the voice and questions cannot finish them at the robot (reception has to re-issue the card).
