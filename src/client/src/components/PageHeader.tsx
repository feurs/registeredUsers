import { Link } from 'react-router'
import './PageHeader.css'

export default function PageHeader({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <header className="page-header">
      <Link to="/" className="page-header__back">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M15 5l-7 7 7 7" />
        </svg>
        Back
      </Link>
      <h1 className="page-header__title">{title}</h1>
      {children}
    </header>
  )
}
