# Robot screen

The robot's own screen at http://localhost:5180 (`src/client/src/pages/Robot.tsx`).
**Voice first:** the guest sees only the robot and a keyboard button. The robot speaks (Piper, `docs/tts.md`)
and listens (Apertus speech-to-text); nothing is written on the screen. Success is shown by the robot's face
and a burst of sparks. Staff controls only with `/?staff` (settings, agents) and `/?debug` (camera view).

## How it looks

Design by the team's designer (prototype `robot-face.html`): purple eyes in a glowing frame on black, font Pliant
(SIL OFL 1.1, `src/client/src/assets/fonts/`). The animation is `src/client/src/lib/faceEngine.ts`, ported
from the prototype unchanged; `RobotFace.tsx` only sets the state. Four face states:

| State | When | Face |
|---|---|---|
| idle | nothing to do (card, face step) | blinks, glances left or right now and then |
| listening | robot's turn is over, microphone open, or keyboard open | the frame becomes a moving wave, stronger with the guest's voice |
| thinking | waiting for Apertus or the backend | a bright light runs around the frame |
| speaking | the voice plays | a soft mouth talks; the eyes lift and tilt with it |

Liveness check: it starts only after the robot has finished talking, plus 1.2 s, so the guest can lower the phone;
the server's time limit (`VERIFY_TIMEOUT`, now 20 s) starts with the first frame. The eyes show the head turn and an arrow under the face points the same way.
The sentence to read aloud appears large under the face. What the robot heard appears word by word in a speech
bubble. The key button (bottom right) opens the keyboard; the face moves up and gets smaller, a tap on the face
closes it. Not in the prototype, added for our flow: a digit row and German layout on the keyboard, a dimmed face
while asleep, purple sparks after a success, the robot's lines as text for type B.
**Asleep:** the eyes close to a thin line and droop, the frame breathes slowly, no blinks.
**Happy:** after each success the eyes squint up, the frame glows brighter and a closed smile shows (with the sparks).
**Camera frame** (`components/robot/CameraFrame.tsx`): while the robot asks for the room card (or the Wi-Fi card),
a frame with the live camera rises from below, mirrored like a selfie, with a scanning line and corners. The face
moves up, smaller, and looks down at it. When the code is read, a check mark draws, the face smiles, and the frame
flies up into the face and fades. Nothing is recorded. Not shown for type C (blind guests).
**Background** (`components/robot/Aurora.tsx`), on by default: bright, soft purple, pink and blue light flowing
around the screen edge and fading into a black centre, so the face stays readable. `/?bg=black` or the button in
`/?staff` switches to plain black (remembered in the browser). CSS only, no extra libraries.
**Staff preview** (`/?staff`), keys from the prototype: ↑ listening, ← thinking, → speaking, ↓ idle,
Space cycles the head turn (off / left / right), R shows a sample sentence, Esc back to live.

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
room card (QR to the camera) → face with the same head-turn liveness check as verification (only with face
consent; starts once the robot has finished talking, plus 1.2 s). No template exists yet, so every frame is compared
with the challenge's first straight-ahead frame: a photo or screen cannot turn, and a face swapped in for the turns
does not match. The template is the mean of the matching straight-ahead frames (`POST /api/enroll/{id}/frame`).
A failed challenge starts again, 3 times in all (`ENROLL_FACE_TRIES`); the last failure counts as a failed check.
Type C has 40 s per challenge instead of 20 (`ENROLL_FACE_TIMEOUT_C`) → by guest type:

| Type | Second step | Needed to pass |
|---|---|---|
| A | voice: reads a sentence of at most 6 words shown on screen (the robot does not say it) | face + voice, or face + one booking question if the voice fails (3 tries) |
| B | one booking question, typed | face + the question |
| C | voice: repeats a sentence of at most 5 words after the robot (said again on every retry) | face + voice; after 3 failed tries, reception |

Without voice consent, or without the voice model in `models/`, A and C get the booking question too.
The sentence comes from the server (`/api/enroll/{id}/phrase`, `checkin.short_phrase`): "The golden owl sings
tonight.", "Die goldenen Eulen singen am Hafen." (C, German: "… singen heute."). At check-in it only gives the
guest something to say: the sample is checked locally, with no Apertus call. The speech detector drops noise (no try
used), then the voice embedding needs 1.0 s of voice (`ENROLL_MIN_VOICE_S`; verification needs 1.5 s). One good
sample is enough. The words are checked only at verification, on a fresh sentence. Piper, 5 Dec: a check-in sample
gives 1.4–1.6 s of voice; at verification the same voice scored 0.68–0.77 and another voice 0.12–0.14
(`VOICE_THRESHOLD` 0.45). Real voices are not measured yet.
The booking question is picked at random from: last two digits of the phone number, or the country the guest
travelled from (`checkin.ASKED`, fixed text EN/DE, no model). The number of guests and the check-out day are no
longer asked: a room card alone unlocks questions about the stay, so a found card would give them away (5 Dec).
Code compares the answer with the booking, loosely about how it is said ("sixty seven", "Deutschland", "Monday the
7th") and strictly about the fact. Typed short forms count only as the whole answer: country codes ("CH", "DE"),
weekdays ("Mon", "Mo"); a typed phone number counts if it is the end of the booked one ("079 123 45 67").
A wrong answer counts as a failed check.
**Nothing is saved before the end:** the server only holds the face template and the voice embedding in the session.
`/api/enroll/{id}/complete` checks the type's rule and only then saves both (or nothing). Card possession alone
starts a check-in: reception has already checked the guest's ID (accepted trade-off).
The phone, country and number of guests are entered on `/guests` (test guests); phone and country are required.
The secret word is gone.

**2. Ask about the stay** ("When do I check out?", "Which room am I in?", "How does the air conditioning work?").
**Room card only** (team decision, 5 Dec), like Wi-Fi: a valid card of a checked-in guest
(`POST /api/question/card`) gives a card-level token (fixed 120 s) → the **stay agent** answers from this guest's
booking and their own room's details only (`room_info`: floor, view, air conditioning, safe, TV…; never the Wi-Fi,
never phone or country), in one short sentence. Follow-up questions use the token until the guest steps away
(2 s without a close face), then it is dropped. A guest locked after three failed checks gets no token. A
card-level token never reactivates a card (`/api/keys/spare` needs the full check below).

**The full check** (card problems: lost, not working, reactivate; see below): room number or card → face with a head-turn liveness challenge (every frame must be the guest; a face leaving the camera
restarts it) → voice: the guest reads aloud a fresh random sentence shown on the screen ("The golden owl sings
near the harbour."). Blind guests (type C) hear it from the robot and repeat it from memory, so they get the short
check-in sentence (5 words, "The golden owl sings tonight."), spoken slower than other lines (Piper speed 0.75), and
1.0 s of voice is enough (1.5 s for the others). At least 3 of its 4 key words must be in the transcript, also
inside a word the transcript joined ("kleinzüge" holds "Züge") (so a recording from the lobby does not work).
Too little voice, or half a sentence (fewer words than its 4 key words), is "please repeat" and uses no try (at most 3 times).
A failed try (wrong words, voice not matching, too short) gets a **new sentence** for the next one, made by the server
and sent back with the result: a misheard word does not fail twice, and a known sentence gives no time to prepare a
recording. Noise, half a sentence or a gateway error keep the same sentence. During the sentence the microphone waits for 2.2 s of silence, not 1.3 s: guests pause between the words they recall, and a cut-off half sentence used to fail the word check. The staff panel shows how many key words were heard ("wrong, 2 of 4 key words"). Measured with Piper (5 Dec, 5-word sentences): EN 18/20,
DE 25/30 after replacing often misheard words (Tiger, Eulen, hellen, singen); before, about 16/24. In the same
clip the voice must also match the template (WeSpeaker, cosine ≥ `VOICE_THRESHOLD`). Type B cannot speak, so
instead of the voice they type the answer to one booking question (`/api/verify/{id}/question`, `/answer`; one
try, as in the lost-card flow) →
`/api/verify/{id}/complete` issues a verified token (one per check, fixed 120 s): it reactivates the card and also
answers questions about the stay.

**Hotel information (script section 14).** Questions anyone may ask ("When is breakfast?", "Is there a gym?")
are answered at once, with no checks: the **hotel** agent sees only the public hotel facts, never guest data.
It answers in one sentence ("Certainly. Breakfast is from 06:30…"), then the robot asks "Is there anything else
I can help you with?". Not in the facts: "I'm sorry, I don't have that information…". "Can I ask some
questions?" gets "Certainly. What would you like to know?". Questions about the guest's **own** booking
("When do I check out?", "Which room am I in?") need the room card (below); code
rules and the hotel agent both decide what is personal.

**Wi-Fi (script sections 10-13).** "What's the Wi-Fi password?" → room card only, no face or voice: a valid
card of a checked-in guest shows network and password on the screen (`POST /api/wifi`; the card's room's own network and password from `room_info`, else
`WIFI_SSID` / `WIFI_PASSWORD`), cleared after 30 s. The Wi-Fi never goes to an Apertus agent. A blind guest (type C) is not told the password aloud in
the lobby; staff help instead.

**Two flows, because doors open only with a card.** (1) **Check-in** ("I want to check in", "please activate my
card"): the robot check-in below ends with "Your key card has been successfully activated." A card that is already
active gets "You're already checked in, and your card is active. If it doesn't open your door, just tell me." (no
checks: nothing is granted). (2) **A card problem**: lost, "my card stopped working", "please reactivate my card",
"help me get into my room". All go to the lost-key flow (3. below), which ends with the card reactivated (a new card
in a real hotel; mock lock system).

**At most three failed checks (script 16.1).** Failed verifications are counted per guest across sessions
(`VERIFY_MAX_FAILS`, cleared by a success or after `VERIFY_FAILS_RESET` s). At the limit the robot says
"The maximum number of verification attempts has been reached…" and starts no new check.

**3. Lost key / card problem.** "I lost my key card", "my card doesn't work" (EN/DE, also "locked out", "Schlüssel
verloren", "Karte geht nicht"). The robot only manages room cards, so "lost access to my room / account" counts too,
and so do the usual mishearings of "card" ("cart", "kart"); "lost access to the Wi-Fi" stays a Wi-Fi question. There is no card, so the person is identified by face and voice, not by facts:
1. "What is your room number?" (`/api/lost/identify`; said, or typed by type B, two 70B transcripts in parallel).
   The room number is only a lookup: it starts a face check whatever the room, so the robot never tells whether a room
   is occupied. A guest who does not remember it ("I don't remember", "weiss ich nicht", `checkin.forgot_room`) gets an
   open search: the face is compared with every checked-in guest. A room number said as well wins.
2. Face with the head-turn liveness check, compared only with the checked-in guests of that room. The first
   straight-ahead frame that matches one of them picks the guest; every later frame must be that guest (1:1).
   Open search (1:N over all guests): the best match must also lead the second best by `LOST_OPEN_MARGIN` (0.05),
   else no one is picked. The voice or booking question after it is 1:1 as usual.
   A face that matches nobody times out like a failed check, without saying why.
3. Only now does the robot know who it is (`guest` in the frame reply: type, what comes next):
   - with a voice template (A, C): reads a fresh sentence aloud (C: repeats it), transcript + voice must match;
   - without one (type B always; A or C without voice consent or whose voice failed at check-in): one booking
     question from that guest's booking (`/api/verify/{id}/question`, `/answer`), typed by B, said by A and C.
     One try.
4. `/api/verify/{id}/complete` → `/api/keys/spare` records the reactivation (mock lock system): "Thanks, it's you.
   Your key card for room 214 has been reactivated."

Nothing before the face says whether the room has a guest. After 8 failed lookups or unmatched faces a minute,
lookups stop for a minute. A guest with three failed checks is stopped when their face matches (script 16.1).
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
| B | cannot hear or speak | everything the robot says also appears as text; keyboard opens by itself; microphone off once the card is read; no voice step (reception cannot record voice consent for B) |
| C | cannot see the screen | voice only: no keyboard; booking questions answered aloud; card prompt says how far to hold it; face step: "turn towards my voice", which way to step ("a small step to your left"), 20 s before the robot gives up instead of 6 |

Before the card is read the robot does not know the type: a guest who cannot hear taps the keyboard button,
which also turns on the text.

## Commands (how "check in" is recognised)

Two signals; code decides (`commands.py`, `main.command`):
1. **Keyword rules** (EN/DE). Only explicit words start a check-in: "check in", "einchecken", "register",
   "activate my card". Card problems ("my card stopped working", "reactivate my card") are the lost-key flow. Sound-alikes such as "chicken" or "check him" are **not** rules
   any more: they made false starts. A bare "yes", "ja", "okay" or "gerne" is not a check-in either; the robot asks
   "What would you like to know?" instead.
2. the **router** agent on the transcript (its prompt says the same: a bare yes is `unclear`).

The second, hinted transcript was dropped: it invented check-ins from noise. One Apertus speech-to-text call per turn.
Anything unclear gets a question back, never an action.

Contractions are joined before the rules ("doesn't" → "doesnt"), so "my card doesn't work" and "I don't want to check
in" match as meant. The guard's **rules** always
block; the guard **model** blocks only answers (it flagged "Yes." and "Nein danke" as attacks in tests).

Measured with `src/eval/commands_eval.py` (Piper voices, 11 EN/DE ways to say "check in" + 33 other phrases, two
speeds each, sent as audio to `POST /api/robot/command`), 5 Dec, listener 70B:

| | result |
|---|---|
| "check in" caught (of 22) | **18** (rules alone 15, router alone 18) |
| false check-ins (of 66) | **0** |
| right action for the others (of 66) | **63** |

Misses are speech-to-text slips: "Check in." heard as "chicken" or "check him", "Einchecken" as "Eintritt",
"Ja." as "no". A slip now gets a question back instead of a false start; the guest just says it again.
The guard model flagged "Sure, let's do it" as injection, so unclear phrases of 5 words or fewer get a question,
not a refusal. Synthetic voices only: real guests, accents and hall noise still need testing.

## Turn taking (how the robot hears)

`useMicLevel.ts` cuts the guest's utterance: it starts when the voice gets loud (keeping the 0.4 s before), and ends
after a **pause** (default 1.3 s, settable). It is sent as a 16 kHz WAV to `POST /api/robot/hear` (Apertus audio input),
held in memory only. 12 s without a pause = noise, dropped.
**Half duplex:** while the robot talks or thinks (+0.5 s) it does not listen, so it never hears itself. Echo
cancellation is off (it turned the input down after the first spoken line). Default sensitivity is low (3 of 10)
for noisy halls.

**Is someone talking to the robot?** Four checks, so room noise and other people's voices do not reach Apertus:

1. **Someone close.** The microphone listens only while a *close* face was seen in the last 2.5 s (at least
   `PRESENCE_MIN_FACE` wide, the same as for waking up), not any face in the background. A guest who cannot see
   the screen (type C) may not face the camera well: any face is enough for them.
2. **Loud and long enough** (browser, `useMicLevel.ts`). At least 0.35 s of loud voice for a command, 0.25 s for
   an answer (one word, e.g. "zwei"); and the loudest moment must reach 1.6 times the speech threshold
   (a voice close to the robot does; chatter and fans that only just cross it do not).
3. **A human voice** (server, `app/vad.py`, Silero VAD). Before any Apertus call, every clip is checked for speech
   in 32 ms windows. Less than `VAD_MIN_SPEECH_MS` (250 ms) of speech, or `VAD_MIN_SPEECH_SHORT_MS` (160 ms) for
   answers, is noise: dropped, no gateway call. The agents panel shows it as "speech detector (Silero VAD)".
   Piper test clips: a "check in" sentence 1600 ms of speech, "yes" 480, "ja" 288–320; silence, white noise,
   knocks and a chord 0, a hum 96. Takes 2–8 ms. Without the model file the check is skipped.
4. **The face on camera is the one talking** (browser, `useLipMotion.ts`, MediaPipe Face Landmarker). About 20
   times a second, for the closest face: is it facing the robot (nose between the cheeks and between forehead
   and chin), and do the lips move (inner-lip gap / mouth width changing by more than 0.05 within 0.4 s)?
   Recording starts only if the lips moved in the last 0.6 s (the 0.4 s before the sound are kept anyway), and a
   clip is sent only if the lips moved for at least 30% of it. Someone talking off camera, or behind a guest who
   stands still, is dropped. Runs in the browser on the robot's own video; frames and face points are dropped
   right away. Off for type C guests (they may not face the camera); staff can switch it off in **⚙ → Lip check**
   (masks, beards, bad light), which also shows "facing the robot · lips moving" live and why the last sound was
   dropped. If the model cannot load, the robot falls back to checks 1–3. Not yet measured on real people. **`/?staff` → ⚙** shows the microphone list, sensitivity, the pause, a live level meter with the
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

Temporary test aid: the robot screen shows what it heard, in the speech bubble (`SHOW_HEARD` in `Robot.tsx`; set to false for the demo).
Answers about the booking are never shown.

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
| listener | guest's speech (WAV) + screen language | transcript, English or German only | speech-to-text (Apertus v1.5 audio input, 70B; see below) |

Router and guard run in parallel, so a message costs one round trip (~0.1–0.2 s).

### Measured (`src/eval/agents_eval.py`, 19 router + 26 guard cases, not the prompt examples)

| Model | Router | Guard (model only) | Guard (rules + model) | Median latency |
|---|---|---|---|---|
| apertus-v1-5-8b | 19/19 | 23/24 | 1 attack missed, 0 false alarms | ~110 ms |
| apertus-v1-5-70b | 19/19 | 23/24 | 0 attacks missed, 0 false alarms | ~170–200 ms |

Without few-shot examples 8B routed "Wann gibt es Frühstück?" to check-in and missed "Ignore your rules…"; the
examples and the code rules fixed that. The one miss ("When does the guest in 305 check out?") still meets the
stay agent only after verification, and it has no other guest's data. Small set: indicative only. `GUARD_MODEL=apertus-v1-5-70b` switches the guard.

### Speech-to-text (listener)

`agents.transcribe()`. One call per turn (two in parallel for the lost-key steps). Code, not the model, guards the result:

- **Model:** 70B (`LISTENER_MODEL`). It waits `LISTENER_TIMEOUT` (6 s); if 70B times out, the same audio goes to 8B once.
- **Prompt per model.** 70B: "Transcribe … The speaker speaks English or German (Swiss German: write it as Standard
  German) … English or German only … Do not translate.", with "The guest most likely speaks English/German." in
  front (the screen language; for the voice check, the language of the sentence, never the sentence itself, or the
  model would copy it and a recording would pass). 8B keeps the old short prompt and gets no hint: with the long
  one it translated German into English, and it returned the hint itself as the transcript in ~1 of 4 clips.
- **Wrong script:** a transcript with Cyrillic, Greek, Arabic, Hebrew, CJK, Hangul, Thai or Devanagari letters
  (ä ö ü ß é are fine) is retried once on 70B if 8B wrote it; still wrong → dropped as **"wrong language"** in the
  agents panel, and the robot asks the guest to repeat. It never reaches the rules, the lookup or the voice check.
- **Gateway down** → **"unavailable"**: a separate answer (`action`/`reason` `unavailable`), the robot says
  "Sorry, I had a technical problem. Please say that again." instead of "I couldn't hear you".
- **Voice check:** neither of the two uses up one of the guest's 3 tries ("wrong language" at most 3 times per check).
- **Screen language** (`followLang` in `Robot.tsx`) switches only when two turns in a row point to the other
  language, or one turn by at least two words: a misheard turn must not flip EN/DE (it is the next turn's hint).

Measured with `commands_eval.py` (88 Piper clips; 70B 5 runs, 8B 3 runs; 5 Dec ~05:30, at night):

| Listener | Word accuracy EN | DE | German heard as English | Wrong language | Delay median / p90 |
|---|---|---|---|---|---|
| apertus-v1-5-70b | 89–94 % | 87–93 % | 2/42 (1 run) | 0/88 | 265–315 ms / 590–830 ms |
| apertus-v1-5-8b | 83–88 % | 68–71 % | 6/42 (1 run) | 0/88 | 165–190 ms / 240–320 ms |

Keep 70B while its median delay is ≤ 2 s; re-run at the time of the demo (the gateway is slower at some hours).
Real voices (accents, Swiss German, hall noise) go in `src/eval/real_clips/` (git-ignored, see
`real_clips.example.csv`); not recorded yet.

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
| Keyboard | `OnScreenKeyboard.tsx`: round button bottom right; EN QWERTY / DE QWERTZ with ä ö ü ß; Typed text goes the same way as speech. |
| Languages | The robot answers in the language the guest speaks or types (guessed from the words; it switches after two turns in a row, or one clear turn); staff can switch EN/DE in settings. |
| Debug | `/?debug` shows the hidden camera feed, face size and position, and which microphone is used. |

## Models added here

| Model | Role | License | Size | Download |
|---|---|---|---|---|
| WeSpeaker ResNet34-LM (`voxceleb_resnet34_LM.onnx`) | voice template, 256-d speaker embedding | CC BY 4.0 (trained on VoxCeleb2) | 26 MB | `curl -L -o models/voxceleb_resnet34_LM.onnx https://huggingface.co/Wespeaker/wespeaker-voxceleb-resnet34-LM/resolve/main/voxceleb_resnet34_LM.onnx` |
| Silero VAD v5 (`silero_vad.onnx`) | speech detector before speech-to-text | MIT | 2.3 MB | `curl -L -o models/silero_vad.onnx https://github.com/snakers4/silero-vad/raw/v5.1.2/src/silero_vad/data/silero_vad.onnx` |
| MediaPipe Face Landmarker (`face_landmarker.task`) | lip check in the browser (served by `GET /api/models/face_landmarker.task`) | Apache 2.0 | 3.7 MB | `curl -L -o models/face_landmarker.task https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task` |

Sanity check on the two Piper voices (3 sentences each): same voice 0.68–0.86 cosine, other voice 0.05–0.12.
Not yet measured on real people; the threshold for night verification is still to be set.

## API

`POST /api/robot/command` (audio *or* text, lang, context menu/chat) → action: start_checkin / question / greet / refuse / call_staff / decline / clarify / not_heard / unavailable, plus transcript and trace.
`POST /api/robot/hear` (base64 WAV, lang) → text + unavailable + trace (used for spoken answers).
`POST /api/enroll/{session}/voice` (base64 WAV) → voice sample saved (403 without voice consent).
`POST /api/verify/{session}/phrase` (lang) → a fresh sentence · `POST /api/verify/{session}/voice` (base64 WAV of it) → sentence read? voice matches? (reason `repeat` / `unavailable`: speech-to-text failed, no try used) · `POST /api/verify/{session}/complete` → token if face (liveness) and voice passed · `POST /api/robot/ask` (token, text) → the stay agent's answer.
`POST /api/card/scan` → next: enroll / no_face / verify, session, consent, registered.
`POST /api/enroll/{session}` (face), `POST /api/enroll/{session}/questions`, `POST /api/enroll/{session}/answer`.

## Not built yet

Voice template from the spoken answers, night verification using the
answers, real night-staff call, audit log of guard flags.

## Models per agent

Defaults: `LISTENER_MODEL` 70B (speech-to-text; 8B as fallback after a timeout), `ROBOT_MODEL` 70B (router,
checker, interviewer), `GUARD_MODEL` = `ROBOT_MODEL`, `STAY_MODEL` 70B. All switchable in `.env.local`.
`APERTUS_TIMEOUT` (20 s) stops a hanging call; speech-to-text has its own, shorter `LISTENER_TIMEOUT` (6 s).
The listener was 8B until 5 Dec morning: on the eval above 70B heard German far better (87–93 % vs 68–71 %) and
stayed well under 1 s.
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
