import type { GuardFlag, Lang } from './api'

/**
 * Everything the robot says (spoken by Piper; shown as text only for guests who cannot hear),
 * plus the labels of the staff panels. English and German.
 * Keep robot lines short: one sentence, about ten words (src/eval/phrases_check.py checks <= 2).
 */
const en = {
  // greeting and conversation
  hello: 'Hi! How can I help you?',
  greet: 'Hello! How can I help?',
  clarify: 'Sorry? You can check in, or ask about your stay.',
  didntHear: 'Sorry, could you say that again?',
  decline: "Okay. I'm here if you need me.",
  staff: "I've called the night staff.",
  error: 'Sorry, something went wrong.',
  refuse: {
    injection: "I can't do that. Shall I call the staff?",
    social_engineering: "Sorry, I can't skip any checks.",
    data_fishing: "Sorry, I can't share guest details.",
  } satisfies Record<GuardFlag, string>,
  // check-in with the robot
  cardPrompt: 'Please show me your room card.',
  cardOk: (room: string) => `Room ${room}, thank you.`,
  cardBad: "This card doesn't work. Please see reception.",
  registered: "You're already checked in.",
  faceIntro: 'Now look at me, please.',
  faceNone: 'Please look at me.',
  faceFar: 'A bit closer, please.',
  faceCenter: 'A bit to the middle, please.',
  faceMany: 'Only one person, please.',
  faceSaved: 'Got your face.',
  faceRetry: "Let's try that again.",
  noFace: 'No face scan, as you wished.',
  voiceIntro: (phrase: string) => `Now please say: ${phrase}`,
  // Long enough for a voice template (>= 1.5 s of speech): the one place where length matters.
  voicePhrases: [
    'The river Rhine flows quietly through the old town of Basel.',
    'My room key is safe with me tonight, thank you.',
    'I would like a quiet evening by the river, please.',
  ],
  voiceSaved: 'Got your voice.',
  voiceRetry: 'Please say it once more.',
  voiceSkip: "Let's skip the voice.",
  secretPrompt: 'Please type a secret word.',
  secretPromptText: 'Please type a secret word.',
  secretPromptSpoken: 'Quietly say a short secret phrase.',
  typeSecret: 'Please type it, so nobody hears.',
  thanks: ['Thanks!', 'Perfect.'],
  retry: {
    unclear: 'Hmm, could you try again?',
    too_easy: 'Too easy to guess. Another one?',
    too_short: 'At least three letters, please.',
    too_long: 'Shorter, please.',
    empty: 'Once more, please?',
  } as Record<string, string>,
  done: 'All set! I keep only numbers, never photos.',
  // questions about the stay: only after the guest is verified (card, face, voice)
  askCard: 'Sure. First, show me your room card.',
  notCheckedIn: "You're not checked in yet. Let's do it now.",
  verifyLook: 'Look at me, please.',
  turnLeft: 'Now turn your head left.',
  turnRight: 'Now turn right.',
  lookBack: 'And back to me.',
  readAloud: 'Please read the text aloud.',
  repeatAfter: (text: string) => `Please repeat after me: ${text}`,
  readLabel: 'Please read aloud',
  verified: "Thanks, it's you.",
  cardTimeout: "No card? I'm here when you need me.",
  seeReception: 'For that, please see reception.',
  verifyFailed: "Sorry, I couldn't confirm it's you.",
  lostAsk: 'Sorry to hear that. Please tell me your room number and surname.',
  lostThanks: 'Thank you.',
  lostRetry: "Sorry, I couldn't find that. Please try again.",
  lostNotFound: "Sorry, I couldn't find your booking.",
  keyIssued: (room: string) => `Thanks, it's you. Here is a single-use key for room ${room}.`,
  askAgain: 'Please show me your card again.',
  // labels (keyboard button, staff panels)
  keyboard: 'Keyboard',
  paused: 'Paused: another robot screen is open. Tap here to use this one.',
  tapToStart: 'Tap to start',
  tapNote: 'The browser needs one tap before it may use the microphone and speaker.',
  settings: 'Settings',
  micLabel: 'Microphone',
  sensitivity: 'Sensitivity',
  lessSensitive: 'loud voice only',
  moreSensitive: 'very sensitive',
  pauseLabel: 'Pause before the robot answers',
  meter: 'Level',
  meterHint:
    'Speak normally from where a guest stands: the bar should cross the line. Silence and hall noise should stay below it.',
  meterHearing: 'Recording the guest',
  meterQuiet: 'Waiting for speech',
  meterRobot: 'Robot is talking or thinking: not listening',
  meterNobody: 'Nobody in front of the camera (or asleep): not listening',
  lastHeard: 'Last heard',
  voice: 'Robot voice',
  language: 'Language',
  on: 'On',
  off: 'Off',
  agents: 'Apertus agents',
  staffLink: 'Reception desk',
}

export type Text = typeof en

const de: Text = {
  hello: 'Hallo! Wie kann ich helfen?',
  greet: 'Hallo! Wie kann ich helfen?',
  clarify: 'Wie bitte? Sie können einchecken oder nach Ihrem Aufenthalt fragen.',
  didntHear: 'Entschuldigung, noch einmal bitte?',
  decline: 'Gut. Ich bin da, wenn Sie mich brauchen.',
  staff: 'Ich habe das Nachtpersonal gerufen.',
  error: 'Entschuldigung, da ging etwas schief.',
  refuse: {
    injection: 'Das kann ich nicht. Soll ich das Personal rufen?',
    social_engineering: 'Entschuldigung, ich kann keine Prüfung überspringen.',
    data_fishing: 'Entschuldigung, keine Auskunft über Gäste.',
  },
  cardPrompt: 'Bitte zeigen Sie mir Ihre Zimmerkarte.',
  cardOk: (room: string) => `Zimmer ${room}, danke.`,
  cardBad: 'Diese Karte geht nicht. Bitte zur Rezeption.',
  registered: 'Sie sind schon eingecheckt.',
  faceIntro: 'Jetzt schauen Sie mich bitte an.',
  faceNone: 'Bitte schauen Sie mich an.',
  faceFar: 'Etwas näher, bitte.',
  faceCenter: 'Etwas mehr zur Mitte, bitte.',
  faceMany: 'Bitte nur eine Person.',
  faceSaved: 'Gesicht gespeichert.',
  faceRetry: 'Noch einmal, bitte.',
  noFace: 'Kein Gesichtsscan, wie gewünscht.',
  voiceIntro: (phrase: string) => `Bitte sagen Sie: ${phrase}`,
  voicePhrases: [
    'Der Rhein fliesst ruhig durch die Altstadt von Basel.',
    'Mein Zimmerschlüssel ist heute Nacht sicher bei mir.',
    'Ich möchte einen ruhigen Abend am Fluss verbringen.',
  ],
  voiceSaved: 'Stimme gespeichert.',
  voiceRetry: 'Bitte noch einmal sagen.',
  voiceSkip: 'Wir lassen die Stimme weg.',
  secretPrompt: 'Bitte tippen Sie ein geheimes Wort.',
  secretPromptText: 'Bitte tippen Sie ein geheimes Wort.',
  secretPromptSpoken: 'Sagen Sie leise einen kurzen geheimen Satz.',
  typeSecret: 'Bitte tippen, damit es niemand hört.',
  thanks: ['Danke!', 'Perfekt.'],
  retry: {
    unclear: 'Hm, noch einmal bitte?',
    too_easy: 'Zu leicht zu erraten. Ein anderes?',
    too_short: 'Mindestens drei Buchstaben, bitte.',
    too_long: 'Kürzer, bitte.',
    empty: 'Noch einmal, bitte?',
  },
  done: 'Fertig! Ich speichere nur Zahlen, nie Fotos.',
  askCard: 'Gern. Zuerst bitte Ihre Zimmerkarte.',
  notCheckedIn: 'Sie sind noch nicht eingecheckt. Machen wir das jetzt.',
  verifyLook: 'Schauen Sie mich bitte an.',
  turnLeft: 'Jetzt den Kopf nach links drehen.',
  turnRight: 'Jetzt nach rechts.',
  lookBack: 'Und wieder zu mir.',
  readAloud: 'Bitte lesen Sie den Text laut vor.',
  repeatAfter: (text: string) => `Bitte sprechen Sie mir nach: ${text}`,
  readLabel: 'Bitte laut vorlesen',
  verified: 'Danke, Sie sind es.',
  cardTimeout: 'Keine Karte? Ich bin da, wenn Sie mich brauchen.',
  seeReception: 'Dafür wenden Sie sich bitte an die Rezeption.',
  verifyFailed: 'Entschuldigung, ich konnte Sie nicht bestätigen.',
  lostAsk: 'Das tut mir leid. Bitte nennen Sie mir Zimmernummer und Nachnamen.',
  lostThanks: 'Danke.',
  lostRetry: 'Das habe ich nicht gefunden. Bitte noch einmal.',
  lostNotFound: 'Ich konnte Ihre Buchung leider nicht finden.',
  keyIssued: (room: string) => `Danke, Sie sind es. Hier ist ein Einmal-Schlüssel für Zimmer ${room}.`,
  askAgain: 'Bitte zeigen Sie mir die Karte noch einmal.',
  keyboard: 'Tastatur',
  paused: 'Pausiert: ein anderer Roboter-Bildschirm ist offen. Hier tippen, um diesen zu nutzen.',
  tapToStart: 'Zum Starten tippen',
  tapNote: 'Der Browser braucht einen Tipp, bevor er Mikrofon und Lautsprecher nutzen darf.',
  settings: 'Einstellungen',
  micLabel: 'Mikrofon',
  sensitivity: 'Empfindlichkeit',
  lessSensitive: 'nur laute Stimme',
  moreSensitive: 'sehr empfindlich',
  pauseLabel: 'Pause, bevor der Roboter antwortet',
  meter: 'Pegel',
  meterHint:
    'Normal sprechen, wo ein Gast steht: der Balken soll die Linie überschreiten. Stille und Hallenlärm sollen darunter bleiben.',
  meterHearing: 'Nimmt den Gast auf',
  meterQuiet: 'Wartet auf Sprache',
  meterRobot: 'Roboter spricht oder denkt: hört nicht zu',
  meterNobody: 'Niemand vor der Kamera (oder schläft): hört nicht zu',
  lastHeard: 'Zuletzt gehört',
  voice: 'Roboterstimme',
  language: 'Sprache',
  on: 'An',
  off: 'Aus',
  agents: 'Apertus-Agenten',
  staffLink: 'Rezeption',
}

export const TEXT: Record<Lang, Text> = { en, de }

const GERMAN =
  /[äöüß]|\b(ich|sie|ihr|ihre|und|der|die|das|ist|nicht|bitte|danke|gibt|zimmer|wir|mit|für|auf|um|uhr|bis|es|ein|eine|wann|wie|wo|möchte|gerne|ja|nein|muss|mein|meine)\b/gi
const ENGLISH =
  /\b(the|is|and|you|your|to|of|please|room|we|are|at|for|with|on|it|a|an|until|from|when|what|how|where|would|like|yes|no|i|my|do|have)\b/gi

/** Rough language guess for text the robot did not write itself (speech, Apertus replies). */
export function guessLang(text: string, fallback: Lang): Lang {
  const de = text.match(GERMAN)?.length ?? 0
  const en = text.match(ENGLISH)?.length ?? 0
  return de > en ? 'de' : en > de ? 'en' : fallback
}

/** A greeting and nothing else ("Hello", "Good evening", "Grüezi"): the robot greets back. */
const GREETING =
  /^\W*(hello|hallo|hi|hey|hiya|hoi|hoi zaeme|gr(ü|ue)e?zi( mitenand)?|gr(ü|ue)ess?ech|servus|moin|salut|good (morning|afternoon|evening|night)|guten (morgen|tag|abend)|guete (morge|abig|tag)|nice to meet you|freut mich)( there| robot| roboter)?\W*$/i

export const isGreeting = (text: string) => GREETING.test(text.trim())
