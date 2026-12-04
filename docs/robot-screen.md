# Robot screen

The robot's own screen at http://localhost:5180 (`src/client/src/pages/Robot.tsx`).
**Voice first:** the guest sees only the robot and a keyboard button. The robot speaks (Piper, `docs/tts.md`)
and listens (Apertus speech-to-text); nothing is written on the screen. Success is shown by the robot's face
and a burst of sparks. Staff controls only with `/?staff` (settings, agents) and `/?debug` (camera view).

## Scenario 1: a guest who has just checked in at reception

Reception checks the passport, asks for consent (face, voice) on `/reception` and hands over the room card (QR).
The guest walks up to the robot:

1. **Robot sleeps** while nobody is in front of the camera, and **listens only while a face is in view**
   (2.5 s grace for looking down). It wakes up for a close face (or a tap): "Would you like to check in with me?"
2. The guest answers by voice (or types). See *Commands* below. Right now the robot has one command, check in:
   checking in is what lets it help with the stay later. Hotel questions come later (`QA_ENABLED=1` turns the
   concierge back on); asked one now, the robot offers the check-in.
3. **Check in with me:**
   - **Room card:** the robot asks for the card and reads the QR (backend checks the HMAC signature).
   - **Face** (only with face consent): spoken guidance ("a little closer", "move to the middle"); the template is
     taken automatically once the face holds still for ~1.2 s. A thin bar under the robot fills meanwhile.
   - **Voice** (only with voice consent): the guest reads a short sentence aloud ("The river Rhine flows through the
     heart of Basel."). The backend keeps only a 256-number speaker embedding (`voice.py`, WeSpeaker ResNet34);
     the audio is dropped. Needs at least 1.5 s of voice; up to 3 tries, then the step is skipped.
   - **Two questions:** the **secret word is typed** (the keyboard opens by itself, input hidden): said aloud in a lobby
     it could be overheard, and speech-to-text garbles single words. The open question is answered by voice, and that
     answer becomes a second voice sample (the template is the mean of the samples).
   - **Done:** spoken summary of what is kept; big burst of sparks.
The robot falls asleep and forgets the conversation when no face has been in view for 6 s (20 s while showing the
card, 30 s while typing).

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

Measured with `src/eval/commands_eval.py` (Piper voices, 24 EN/DE ways to say "check in" + 16 other phrases, two
speeds each, sent as audio to `POST /api/robot/command`):

| | plain transcript, router only | + rules | + hinted transcript (final) |
|---|---|---|---|
| "check in" caught (of 48) | 35–39 | 38–42 | **43–45** (varies run to run) |
| false check-ins (of 32) | | | **0** |
| right action for the others (of 32: questions, staff, no, greetings) | | | **30–32** |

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

## Apertus agents

Each agent is a separate Apertus 8B call with one job, its own prompt, and only the data that job needs
(`src/server/app/agents.py`). Agents return labels or text; **code decides** every step (`main.py`).
None of them sees guest data or can grant anything. The **Apertus agents** button on the screen shows,
for each step, which agents ran, what they returned and how long they took.

| Agent | Input | Output | Used for |
|---|---|---|---|
| router | guest message | check_in / question / staff / unclear | what the guest wants |
| guard | guest message or answer | safe / injection / social_engineering / data_fishing | refuse politely, never argue; code regex rules run first |
| concierge | conversation + public hotel facts | short answer | "ask a question" |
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
concierge, which has no guest data. Small set: indicative only. `GUARD_MODEL=apertus-v1-5-70b` switches the guard.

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

`POST /api/robot/command` (audio *or* text) → action: start_checkin / refuse / call_staff / decline / checkin_only / answer / clarify / not_heard, plus transcript and trace.
`POST /api/robot/hear` (base64 WAV) → text + trace (used for spoken answers).
`POST /api/enroll/{session}/voice` (base64 WAV) → voice sample saved (403 without voice consent).
`POST /api/robot/message` (text, history, lang, mode) → action: refuse / call_staff / start_checkin / answer / clarify, plus trace.
`POST /api/card/scan` → next: enroll / no_face / verify, session, consent, registered.
`POST /api/enroll/{session}` (face), `POST /api/enroll/{session}/questions`, `POST /api/enroll/{session}/answer`.

## Not built yet

Voice template from the spoken answers, night verification using the
answers, real night-staff call, audit log of guard flags.
