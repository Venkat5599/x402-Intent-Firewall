/** The shield mark, shared by the landing page and the dashboard. */
export default function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <path d="M12 1.6 3 5v6.4c0 5.4 3.8 10 9 11.4 5.2-1.4 9-6 9-11.4V5z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <path d="m7.8 12.2 2.9 2.9 5.5-5.9" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
