import type { Description, FaceResult } from '../lib/api'
import { cosine, SFACE_THRESHOLD } from '../lib/face'

type Failed = { error: string }

export type Capture = {
  id: number
  time: string
  image: string
  /** null = not sent to Apertus */
  description: Description | Failed | null
  /** null = face service not available */
  face: FaceResult | Failed | null
  /** undefined = not comparing; null = previous frame had no face */
  previousFeature: number[] | null | undefined
}

export default function CaptureLog({ captures }: { captures: Capture[] }) {
  if (captures.length === 0) return <p className="log__empty">Start the camera, then capture a frame.</p>
  return (
    <ol className="log">
      {captures.map((c) => (
        <li key={c.id} className="log__item">
          <img src={c.image} alt="Captured frame" />
          <div>
            <DescriptionText description={c.description} />
            {c.face && <FaceMatch face={c.face} previousFeature={c.previousFeature} />}
            <p className="meta">{c.time}</p>
          </div>
        </li>
      ))}
    </ol>
  )
}

function DescriptionText({ description }: { description: Capture['description'] }) {
  if (!description) return <p className="meta">Not sent to Apertus.</p>
  if ('error' in description) return <p className="err">{description.error}</p>
  return (
    <>
      <p>{description.text}</p>
      <p className="meta">
        {description.model}, {description.ms} ms
      </p>
    </>
  )
}

function FaceMatch({ face, previousFeature }: { face: FaceResult | Failed; previousFeature: Capture['previousFeature'] }) {
  if ('error' in face) return <MatchBox verdict="error" verdictClass="err" detail={face.error} />
  if (!face.face) return <MatchBox verdict="no face found in this frame" detail={`${face.ms} ms, local`} />

  const extra = face.faces > 1 ? ` ${face.faces} faces in frame, using the largest.` : ''
  if (previousFeature === undefined) {
    return <MatchBox verdict="face found" detail={`Detection confidence ${Math.round(face.score * 100)}%.${extra} ${face.ms} ms`} />
  }
  if (previousFeature === null) {
    return <MatchBox verdict="face found, nothing to compare" detail={`No face in the previous frame.${extra} ${face.ms} ms`} />
  }
  const score = cosine(previousFeature, face.feature)
  const same = score >= SFACE_THRESHOLD
  return (
    <MatchBox
      verdict={`${same ? 'Same person' : 'Different person'}, cosine ${score.toFixed(3)}`}
      verdictClass={same ? 'ok' : 'err'}
      detail={`Same person at ${SFACE_THRESHOLD} or above (OpenCV's recommended threshold).${extra} ${face.ms} ms, nothing leaves this machine.`}
    />
  )
}

function MatchBox({ verdict, verdictClass, detail }: { verdict: string; verdictClass?: string; detail: string }) {
  return (
    <div className="match">
      <b>
        OpenCV SFace: <span className={verdictClass}>{verdict}</span>
      </b>
      <small>{detail}</small>
    </div>
  )
}
