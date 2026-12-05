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
  clarify: "Sorry, I didn't get that. How can I help you?",
  // script 16.4
  didntHear: "I couldn't hear you clearly. Please try again.",
  // speech-to-text failed on our side (Apertus): not the guest's fault
  techRetry: 'Sorry, I had a technical problem. Please say that again.',
  // script 14, end of conversation
  decline: 'Thank you, and have a wonderful day!',
  // script 16.7 (mock: the real robot pages the staff)
  staff: "I've notified a member of our reception staff. Please wait here for assistance.",
  // script 16.6
  error: "I'm sorry, the service is temporarily unavailable. Please request assistance from our reception staff.",
  refuse: {
    injection: "I can't do that. Shall I call the staff?",
    social_engineering: "Sorry, I can't skip any checks.",
    data_fishing: "Sorry, I can't share guest details.",
  } satisfies Record<GuardFlag, string>,
  // check-in with the robot
  // script 2, branch A (the prototype reads the QR code with the camera)
  cardPrompt: 'Wonderful. Please hold your room card up to my camera, with the QR code facing me.',
  cardOk: (room: string) => `Room ${room}, thank you.`,
  // script 10 branch B / 16.2
  cardBad:
    "I'm sorry, I couldn't find an active guest record associated with this card. Please contact the reception staff for assistance.",
  faceIntro: 'Please look straight at me and hold still for a moment.',
  faceNone: 'Please look at me.',
  faceFar: 'A bit closer, please.',
  faceCenter: 'A bit to the middle, please.',
  faceMany: 'Only one person, please.',
  // type C (cannot see the screen or the camera)
  faceIntroC: 'Please turn towards my voice and hold still for a moment.',
  faceNoneC: "I can't see your face yet. Please turn towards my voice.",
  faceStepLeftC: 'Please take a small step to your left.',
  faceStepRightC: 'Please take a small step to your right.',
  faceSaved: 'Got your face.',
  // script 16.4
  faceRetry: "I couldn't capture your face clearly. Please position yourself in front of the camera and try again.",
  noFace: 'No face scan, as you wished.',
  voiceIntro: 'Now I would like to learn your voice. Please say after me:',
  // type A: the sentence is on the screen; the robot does not say it
  voiceRead: 'Now I would like to learn your voice. Please read the text on the screen aloud.',
  voiceSaved: 'Got your voice.',
  voiceRetry: 'Please say it once more.',
  voiceWhole: 'Please say the whole sentence once more.',
  voiceSkip: "Let's skip the voice.",
  // type C: a retry says the sentence again (they cannot read it)
  voiceAgainC: 'Once more, please. Say after me:',
  // type C: the voice could not be recorded (no booking question instead)
  voiceFail: "Sorry, I couldn't record your voice. Please see our reception team.",
  // Check-in: one question about the booking after the face (type B, or when the voice failed)
  bookingIntro: 'One short question about your booking.',
  bookingNoMatch: "Sorry, that doesn't match your booking. Please see our reception team.",
  thanks: ['Thanks!', 'Perfect.'],
  retry: {
    unclear: 'Hmm, could you try again?',
    too_easy: 'Too easy to guess. Another one?',
    too_short: 'At least three letters, please.',
    too_long: 'Shorter, please.',
    empty: 'Once more, please?',
  } as Record<string, string>,
  // script 2-4: activation after the robot check-in
  done: 'Your key card has been successfully activated. You can take it now.',
  doneC: "Your key card has been successfully activated. It's in the slot below the card reader.",
  // script 2, branch B: the face is already saved, so verify, then reactivate
  // questions about the own stay: only after the guest is verified (card, face, voice)
  askCard: 'Yes, of course. Please hold your key card up to my camera.',
  alreadyActive: "You're already checked in, and your card is active. If it doesn't open your door, just tell me.",
  verifyLook: 'Please look straight at me.',
  // script 4 (blind guest)
  verifyLookC: 'Please turn towards my voice and lift your head a little.',
  // script 2: "slowly turn your head to the left, then to the right" (the order is random, so one step at a time)
  turnLeft: 'Now please slowly turn your head to the left.',
  turnRight: 'Now slowly to the right.',
  lookBack: 'And back to me.',
  readAloud: 'For voice verification, please read the text on the screen aloud.',
  // Voice check: a failed try gets a new sentence (type C hears it)
  newSentence: "Let's try a new sentence. Please read it aloud.",
  newSentenceC: "Let's try a new sentence. Say after me:",
  repeatAfter: 'For voice verification, please repeat after me:',
  readLabel: 'Please read aloud',
  verified: "Thanks, it's you.",
  cardTimeout: "No card? I'm here when you need me.",
  seeReception:
    "I'm sorry, the required verification method is not available for your guest profile. Please request assistance from our reception staff.",
  // script 16.1
  verifyFailed: "Sorry, I couldn't confirm it's you.",
  maxAttempts:
    'The maximum number of verification attempts has been reached. Please wait for a member of our reception staff to assist you.',
  // script 6-9
  lostAsk: "Sure, I'll help after a quick check. What is your room number?",
  lostAskTyped: "Sure, I'll help after a quick check. Please type your room number.",
  lostRoomAgain: "Sorry, which room number? If you don't remember it, just say so.",
  lostThanks: 'Thank you.',
  lostNoRoom: "No problem, I'll find you by your face. Please look at the camera.",
  // script 16.2
  lostNotFound:
    "I'm sorry, I couldn't find a matching active guest record. Please request assistance from our reception staff.",
  cardReactivated: (room: string) => `Thanks, it's you. Your key card for room ${room} has been reactivated.`,
  // script 14: public hotel information, no checks
  info: (answer: string) => `Certainly. ${answer}`,
  anythingElse: 'Is there anything else I can help you with?',
  askWhat: 'Certainly. What would you like to know?',
  noInfo: "I'm sorry, I don't have that information at the moment. Please contact the reception staff for assistance.",
  // script 10-13: Wi-Fi with the room card only
  wifiAsk:
    'Wi-Fi access is reserved for registered hotel guests. Please hold your key card up to my camera to verify your guest access.',
  wifiOk: 'Thank you, your guest access is verified. The Wi-Fi password is now on the screen.',
  wifiOkC: 'Your guest access is verified. For the Wi-Fi details, a member of our reception staff will help you.',
  wifiBye: 'Thank you, and enjoy your stay!',
  wifiNetwork: 'Network',
  wifiPassword: 'Password',
  askAgain: 'Please show me your card again.',
  // labels (keyboard button, staff panels)
  keyboard: 'Keyboard',
  showQr: 'Hold the QR code inside the frame',
  // under the round face camera
  camLook: 'Look straight at me',
  camLeft: 'Turn your head to the left',
  camRight: 'Turn your head to the right',
  camDone: 'Done',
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
  meterNobody: 'Nobody close to the camera (or asleep): not listening',
  lipCheck: 'Lip check',
  lipHint: 'Only sound from the person facing the robot, while their lips move, is sent. Switch off for masks or bad light.',
  lipOff: 'Off: sound checks only',
  lipTypeC: 'Off for this guest (type C)',
  lipLoading: 'Loading the face model…',
  lipNoFace: 'No face',
  lipFacing: 'Facing the robot',
  lipNotFacing: 'Not facing the robot',
  lipMoving: 'lips moving',
  lipStill: 'lips still',
  lastDropped: 'Last sound dropped',
  lastHeard: 'Last heard',
  voice: 'Robot voice',
  language: 'Language',
  on: 'On',
  off: 'Off',
  agents: 'Apertus agents',
}

export type Text = typeof en

const de: Text = {
  hello: 'Hallo! Wie kann ich helfen?',
  greet: 'Hallo! Wie kann ich helfen?',
  clarify: 'Entschuldigung, das habe ich nicht verstanden. Wie kann ich helfen?',
  didntHear: 'Ich habe Sie nicht gut verstanden. Bitte versuchen Sie es noch einmal.',
  techRetry: 'Entschuldigung, ich hatte ein technisches Problem. Bitte sagen Sie das noch einmal.',
  decline: 'Vielen Dank und einen schönen Tag!',
  staff: 'Ich habe unser Rezeptionsteam benachrichtigt. Bitte warten Sie hier.',
  error: 'Der Dienst ist leider vorübergehend nicht verfügbar. Bitte wenden Sie sich an unser Rezeptionsteam.',
  refuse: {
    injection: 'Das kann ich nicht. Soll ich das Personal rufen?',
    social_engineering: 'Entschuldigung, ich kann keine Prüfung überspringen.',
    data_fishing: 'Entschuldigung, keine Auskunft über Gäste.',
  },
  cardPrompt: 'Wunderbar. Bitte halten Sie Ihre Zimmerkarte mit dem QR-Code vor meine Kamera.',
  cardOk: (room: string) => `Zimmer ${room}, danke.`,
  cardBad:
    'Zu dieser Karte habe ich leider keinen aktiven Gast gefunden. Bitte wenden Sie sich an unser Rezeptionsteam.',
  faceIntro: 'Bitte schauen Sie mich direkt an und halten Sie kurz still.',
  faceNone: 'Bitte schauen Sie mich an.',
  faceFar: 'Etwas näher, bitte.',
  faceCenter: 'Etwas mehr zur Mitte, bitte.',
  faceMany: 'Bitte nur eine Person.',
  faceIntroC: 'Bitte drehen Sie sich zu meiner Stimme und halten Sie kurz still.',
  faceNoneC: 'Ich sehe Ihr Gesicht noch nicht. Bitte drehen Sie sich zu meiner Stimme.',
  faceStepLeftC: 'Bitte machen Sie einen kleinen Schritt nach links.',
  faceStepRightC: 'Bitte machen Sie einen kleinen Schritt nach rechts.',
  faceSaved: 'Gesicht gespeichert.',
  faceRetry: 'Ich konnte Ihr Gesicht nicht gut erfassen. Bitte stellen Sie sich vor die Kamera und versuchen Sie es noch einmal.',
  noFace: 'Kein Gesichtsscan, wie gewünscht.',
  voiceIntro: 'Jetzt möchte ich Ihre Stimme kennenlernen. Bitte sprechen Sie mir nach:',
  voiceRead: 'Jetzt möchte ich Ihre Stimme kennenlernen. Bitte lesen Sie den Text auf dem Bildschirm laut vor.',
  voiceSaved: 'Stimme gespeichert.',
  voiceRetry: 'Bitte noch einmal sagen.',
  voiceWhole: 'Bitte sagen Sie den ganzen Satz noch einmal.',
  voiceSkip: 'Wir lassen die Stimme weg.',
  voiceAgainC: 'Noch einmal, bitte. Sprechen Sie mir nach:',
  voiceFail: 'Leider konnte ich Ihre Stimme nicht aufnehmen. Bitte wenden Sie sich an unser Rezeptionsteam.',
  bookingIntro: 'Eine kurze Frage zu Ihrer Buchung.',
  bookingNoMatch: 'Das passt leider nicht zu Ihrer Buchung. Bitte wenden Sie sich an unser Rezeptionsteam.',
  thanks: ['Danke!', 'Perfekt.'],
  retry: {
    unclear: 'Hm, noch einmal bitte?',
    too_easy: 'Zu leicht zu erraten. Ein anderes?',
    too_short: 'Mindestens drei Buchstaben, bitte.',
    too_long: 'Kürzer, bitte.',
    empty: 'Noch einmal, bitte?',
  },
  done: 'Ihre Zimmerkarte wurde erfolgreich aktiviert. Sie können sie jetzt nehmen.',
  doneC: 'Ihre Zimmerkarte wurde erfolgreich aktiviert. Sie liegt im Fach unter dem Kartenleser.',
  askCard: 'Ja, gern. Bitte halten Sie Ihre Zimmerkarte vor meine Kamera.',
  alreadyActive: 'Sie sind schon eingecheckt, Ihre Karte ist aktiv. Falls sie die Tür nicht öffnet, sagen Sie es mir einfach.',
  verifyLook: 'Bitte schauen Sie mich direkt an.',
  verifyLookC: 'Bitte drehen Sie sich zu meiner Stimme und heben Sie den Kopf ein wenig.',
  turnLeft: 'Jetzt drehen Sie den Kopf bitte langsam nach links.',
  turnRight: 'Jetzt langsam nach rechts.',
  lookBack: 'Und wieder zu mir.',
  readAloud: 'Für die Stimmprüfung lesen Sie bitte den Text auf dem Bildschirm laut vor.',
  newSentence: 'Versuchen wir einen neuen Satz. Bitte lesen Sie ihn laut vor.',
  newSentenceC: 'Versuchen wir einen neuen Satz. Sprechen Sie mir nach:',
  repeatAfter: 'Für die Stimmprüfung sprechen Sie mir bitte nach:',
  readLabel: 'Bitte laut vorlesen',
  verified: 'Danke, Sie sind es.',
  cardTimeout: 'Keine Karte? Ich bin da, wenn Sie mich brauchen.',
  seeReception:
    'Die nötige Prüfung ist für Ihr Gastprofil leider nicht verfügbar. Bitte wenden Sie sich an unser Rezeptionsteam.',
  verifyFailed: 'Entschuldigung, ich konnte Sie nicht bestätigen.',
  maxAttempts: 'Die maximale Zahl an Prüfversuchen ist erreicht. Bitte warten Sie auf unser Rezeptionsteam.',
  lostAsk: 'Gern, ich helfe nach einer kurzen Prüfung. Wie ist Ihre Zimmernummer?',
  lostAskTyped: 'Gern, ich helfe nach einer kurzen Prüfung. Bitte tippen Sie Ihre Zimmernummer.',
  lostRoomAgain: 'Entschuldigung, welche Zimmernummer? Wenn Sie sie nicht wissen, sagen Sie es einfach.',
  lostThanks: 'Danke.',
  lostNoRoom: 'Kein Problem, ich finde Sie über Ihr Gesicht. Bitte schauen Sie in die Kamera.',
  lostNotFound: 'Ich habe leider keinen passenden aktiven Gast gefunden. Bitte wenden Sie sich an unser Rezeptionsteam.',
  cardReactivated: (room: string) => `Danke, Sie sind es. Ihre Zimmerkarte für Zimmer ${room} wurde reaktiviert.`,
  info: (answer: string) => `Gern. ${answer}`,
  anythingElse: 'Kann ich sonst noch etwas für Sie tun?',
  askWhat: 'Gern. Was möchten Sie wissen?',
  noInfo: 'Diese Information habe ich leider gerade nicht. Bitte wenden Sie sich an unser Rezeptionsteam.',
  wifiAsk: 'WLAN gibt es nur für registrierte Gäste. Bitte halten Sie Ihre Zimmerkarte vor meine Kamera.',
  wifiOk: 'Danke, Ihr Gastzugang ist bestätigt. Das WLAN-Passwort steht jetzt auf dem Bildschirm.',
  wifiOkC: 'Ihr Gastzugang ist bestätigt. Für die WLAN-Daten hilft Ihnen unser Rezeptionsteam.',
  wifiBye: 'Vielen Dank und einen schönen Aufenthalt!',
  wifiNetwork: 'Netzwerk',
  wifiPassword: 'Passwort',
  askAgain: 'Bitte zeigen Sie mir die Karte noch einmal.',
  keyboard: 'Tastatur',
  showQr: 'QR-Code in den Rahmen halten',
  camLook: 'Schauen Sie mich direkt an',
  camLeft: 'Kopf nach links drehen',
  camRight: 'Kopf nach rechts drehen',
  camDone: 'Fertig',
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
  meterNobody: 'Niemand nah an der Kamera (oder schläft): hört nicht zu',
  lipCheck: 'Lippen-Check',
  lipHint: 'Nur Ton der Person, die den Roboter ansieht und die Lippen bewegt, wird gesendet. Bei Masken oder schlechtem Licht ausschalten.',
  lipOff: 'Aus: nur Ton-Prüfung',
  lipTypeC: 'Aus für diesen Gast (Typ C)',
  lipLoading: 'Gesichtsmodell lädt…',
  lipNoFace: 'Kein Gesicht',
  lipFacing: 'Schaut den Roboter an',
  lipNotFacing: 'Schaut nicht zum Roboter',
  lipMoving: 'Lippen bewegen sich',
  lipStill: 'Lippen still',
  lastDropped: 'Letzter Ton verworfen',
  lastHeard: 'Zuletzt gehört',
  voice: 'Roboterstimme',
  language: 'Sprache',
  on: 'An',
  off: 'Aus',
  agents: 'Apertus-Agenten',
}

export const TEXT: Record<Lang, Text> = { en, de }

const GERMAN =
  /[äöüß]|\b(ich|sie|ihr|ihre|und|der|die|das|ist|nicht|bitte|danke|gibt|zimmer|wir|mit|für|auf|um|uhr|bis|es|ein|eine|wann|wie|wo|möchte|gerne|ja|nein|muss|mein|meine)\b/gi
const ENGLISH =
  /\b(the|is|and|you|your|to|of|please|room|we|are|at|for|with|on|it|a|an|until|from|when|what|how|where|would|like|yes|no|i|my|do|have)\b/gi

/** Which language has more matching words, and by how many (null on a tie). */
export function langVote(text: string): { lang: Lang | null; margin: number } {
  const de = text.match(GERMAN)?.length ?? 0
  const en = text.match(ENGLISH)?.length ?? 0
  return { lang: de > en ? 'de' : en > de ? 'en' : null, margin: Math.abs(de - en) }
}

/** Rough language guess for text the robot did not write itself (speech, Apertus replies). */
export function guessLang(text: string, fallback: Lang): Lang {
  return langVote(text).lang ?? fallback
}

/** A greeting and nothing else ("Hello", "Good evening", "Grüezi"): the robot greets back. */
const GREETING =
  /^\W*(hello|hallo|hi|hey|hiya|hoi|hoi zaeme|gr(ü|ue)e?zi( mitenand)?|gr(ü|ue)ess?ech|servus|moin|salut|good (morning|afternoon|evening|night)|guten (morgen|tag|abend)|guete (morge|abig|tag)|nice to meet you|freut mich)( there| robot| roboter)?\W*$/i

export const isGreeting = (text: string) => GREETING.test(text.trim())
