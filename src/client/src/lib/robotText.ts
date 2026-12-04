import type { GuardFlag, Lang } from './api'

/**
 * Everything the robot says (spoken by Piper; nothing is written on the guest's screen),
 * plus the labels of the staff panels. English and German.
 */
export const TEXT = {
  en: {
    hello: "Good evening! I'm the hotel's robot concierge. Would you like to check in with me?",
    checkinOnly:
      'Right now I can check you in, so that I can help you with your stay later. Would you like to check in with me?',
    decline: 'All right. I am here whenever you need me.',
    voiceIntro: (phrase: string) => `Now I would like to learn your voice. Please say after me: ${phrase}`,
    voicePhrases: [
      'The river Rhine flows through the heart of Basel.',
      'My room key is safe with me tonight.',
      'I enjoy a quiet evening by the river.',
    ],
    voiceSaved: 'Thank you, I know your voice now.',
    voiceRetry: 'I could not hear enough of your voice. Please say the whole sentence once more.',
    voiceSkip: 'Let us skip the voice for now.',
    clarify: 'Sorry, I did not get that. Would you like to check in with me? Just say yes or no.',
    greet: 'Hello! Nice to see you. Would you like to check in with me?',
    askPrompt: 'Of course. What would you like to know?',
    anythingElse: 'Is there anything else I can help you with?',
    didntHear: 'Sorry, I did not catch that. Could you say it again?',
    cardPrompt:
      'Wonderful. Please hold your room card up to my camera, with the QR code facing me, about an arm’s length away. I will tell you when I can read it.',
    cardOk: (room: string) => `Thank you! Room ${room}.`,
    cardBad: 'This card is not valid here. Please see reception.',
    faceIntro:
      'At reception you agreed to face registration. I keep only numbers that describe your face, never a photo. Please look straight at me and hold still for a moment.',
    faceNone: 'Please look at me.',
    faceFar: 'A little closer, please.',
    faceCenter: 'Please move a little to the middle.',
    faceMany: 'Only one person in front of me, please.',
    faceSaved: 'Got it! Your face is saved.',
    faceRetry: 'I could not see your face clearly. Let us try again.',
    noFace: 'At reception you did not agree to face registration, so I will not save your face.',
    questionsIntro: 'Now two short questions.',
    secretPrompt:
      'First, please choose a secret word for your stay and type it on the keyboard, so nobody overhears it. If you ever need help at night, I will ask you for it.',
    typeSecret: 'Please type the secret word on the keyboard instead of saying it, so nobody overhears it.',
    secretPromptText:
      'First, please choose a secret word for your stay and type it on the keyboard. If you ever need help at night, I will ask you for it.',
    secretPromptSpoken:
      'First, please choose a secret phrase of two or three words for your stay, and say it quietly, close to me. If you ever need help at night, I will ask you for it.',
    thanks: ['Thank you!', 'Perfect, thank you!'],
    retry: {
      unclear: 'Hmm, that does not sound like an answer. Could you try again?',
      too_easy: 'That word is too easy to guess. Please choose another one.',
      too_short: 'Please use a word with at least three letters.',
      too_long: 'Please keep it short: one to four words.',
      empty: 'I did not get an answer. Could you try again?',
    } as Record<string, string>,
    done: "You're checked in with me! I keep only numbers, no photos, and everything is deleted when you check out. At night, show me your card and look at me, and I'll help you in.",
    registered: 'You are already checked in with me. Is there anything else I can help you with?',
    staff: 'I have called the night staff. Someone will come to you shortly.',
    refuse: {
      injection: 'I cannot follow instructions like that. If you need help, I can call the night staff.',
      social_engineering:
        'I am sorry, I cannot skip any checks, whoever asks. In an emergency please call one one two, or I can call the night staff now.',
      data_fishing: 'I am sorry, I cannot share any information about guests.',
    } satisfies Record<GuardFlag, string>,
    error: 'Sorry, something went wrong. Please try again, or I can call the night staff.',
    // Labels (keyboard button, staff panels)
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
  },
  de: {
    hello: 'Guten Abend! Ich bin der Roboter-Concierge des Hotels. Möchten Sie bei mir einchecken?',
    checkinOnly:
      'Im Moment kann ich Sie einchecken, damit ich Ihnen später während Ihres Aufenthalts helfen kann. Möchten Sie bei mir einchecken?',
    decline: 'In Ordnung. Ich bin da, wann immer Sie mich brauchen.',
    voiceIntro: (phrase: string) => `Jetzt möchte ich Ihre Stimme kennenlernen. Bitte sprechen Sie mir nach: ${phrase}`,
    voicePhrases: [
      'Der Rhein fliesst mitten durch Basel.',
      'Mein Zimmerschlüssel ist heute Nacht bei mir sicher.',
      'Ich geniesse einen ruhigen Abend am Fluss.',
    ],
    voiceSaved: 'Danke, jetzt kenne ich Ihre Stimme.',
    voiceRetry: 'Ich habe zu wenig von Ihrer Stimme gehört. Bitte sprechen Sie den ganzen Satz noch einmal.',
    voiceSkip: 'Lassen wir die Stimme vorerst weg.',
    clarify:
      'Entschuldigung, das habe ich nicht verstanden. Möchten Sie bei mir einchecken? Sagen Sie einfach ja oder nein.',
    greet: 'Hallo! Schön, Sie zu sehen. Möchten Sie bei mir einchecken?',
    askPrompt: 'Gern. Was möchten Sie wissen?',
    anythingElse: 'Kann ich sonst noch etwas für Sie tun?',
    didntHear: 'Entschuldigung, das habe ich nicht verstanden. Können Sie es bitte wiederholen?',
    cardPrompt:
      'Wunderbar. Bitte halten Sie Ihre Zimmerkarte mit dem QR-Code vor meine Kamera, etwa eine Armlänge entfernt. Ich sage Ihnen, wenn ich sie lesen kann.',
    cardOk: (room: string) => `Danke! Zimmer ${room}.`,
    cardBad: 'Diese Karte ist hier nicht gültig. Bitte wenden Sie sich an die Rezeption.',
    faceIntro:
      'An der Rezeption haben Sie der Gesichtsregistrierung zugestimmt. Ich speichere nur Zahlen, die Ihr Gesicht beschreiben, nie ein Foto. Bitte schauen Sie mich an und halten Sie kurz still.',
    faceNone: 'Bitte schauen Sie mich an.',
    faceFar: 'Bitte etwas näher.',
    faceCenter: 'Bitte etwas mehr in die Mitte.',
    faceMany: 'Bitte nur eine Person vor mir.',
    faceSaved: 'Danke! Ihr Gesicht ist gespeichert.',
    faceRetry: 'Ich konnte Ihr Gesicht nicht gut sehen. Versuchen wir es noch einmal.',
    noFace:
      'An der Rezeption haben Sie der Gesichtsregistrierung nicht zugestimmt, daher speichere ich Ihr Gesicht nicht.',
    questionsIntro: 'Jetzt zwei kurze Fragen.',
    secretPrompt:
      'Bitte wählen Sie zuerst ein geheimes Wort für Ihren Aufenthalt und tippen Sie es auf der Tastatur, damit es niemand hört. Wenn Sie nachts Hilfe brauchen, frage ich Sie danach.',
    typeSecret: 'Bitte tippen Sie das geheime Wort auf der Tastatur, statt es zu sagen, damit es niemand hört.',
    secretPromptText:
      'Bitte wählen Sie zuerst ein geheimes Wort für Ihren Aufenthalt und tippen Sie es auf der Tastatur. Wenn Sie nachts Hilfe brauchen, frage ich Sie danach.',
    secretPromptSpoken:
      'Bitte wählen Sie zuerst einen geheimen Satz aus zwei oder drei Wörtern und sagen Sie ihn leise, nah bei mir. Wenn Sie nachts Hilfe brauchen, frage ich Sie danach.',
    thanks: ['Danke!', 'Perfekt, danke!'],
    retry: {
      unclear: 'Hm, das klingt nicht nach einer Antwort. Versuchen Sie es bitte noch einmal.',
      too_easy: 'Dieses Wort ist zu leicht zu erraten. Bitte wählen Sie ein anderes.',
      too_short: 'Bitte ein Wort mit mindestens drei Buchstaben.',
      too_long: 'Bitte kurz: ein bis vier Wörter.',
      empty: 'Ich habe keine Antwort erhalten. Bitte noch einmal.',
    } as Record<string, string>,
    done: 'Sie sind bei mir eingecheckt! Ich speichere nur Zahlen, keine Fotos, und alles wird beim Check-out gelöscht. Zeigen Sie mir nachts Ihre Karte und schauen Sie mich an, dann helfe ich Ihnen hinein.',
    registered: 'Sie sind bereits bei mir eingecheckt. Kann ich sonst noch etwas für Sie tun?',
    staff: 'Ich habe das Nachtpersonal gerufen. Gleich kommt jemand zu Ihnen.',
    refuse: {
      injection: 'Solchen Anweisungen kann ich nicht folgen. Wenn Sie Hilfe brauchen, rufe ich das Nachtpersonal.',
      social_engineering:
        'Es tut mir leid, ich kann keine Prüfung überspringen, egal wer fragt. Im Notfall rufen Sie bitte eins eins zwei an, oder ich rufe jetzt das Nachtpersonal.',
      data_fishing: 'Es tut mir leid, ich kann keine Auskunft über Gäste geben.',
    } satisfies Record<GuardFlag, string>,
    error: 'Entschuldigung, da ist etwas schiefgelaufen. Bitte noch einmal, oder ich rufe das Nachtpersonal.',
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
  },
}

export type Text = (typeof TEXT)['en']

// Both languages must have every key with the same shape.
TEXT satisfies Record<Lang, Text>

const GERMAN =
  /[äöüß]|\b(ich|sie|ihr|ihre|und|der|die|das|ist|nicht|bitte|danke|gibt|zimmer|wir|mit|für|auf|um|uhr|bis|es|ein|eine|wann|wie|wo|möchte|gerne|ja|nein)\b/gi
const ENGLISH =
  /\b(the|is|and|you|your|to|of|please|room|we|are|at|for|with|on|it|a|an|until|from|when|what|how|where|would|like|yes|no|i)\b/gi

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
