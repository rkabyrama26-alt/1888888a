import type { ProjectStack } from '../types/app-builder.ts';

export function StackBadgeIcon({
  stack,
  className = 'w-6 h-6',
}: {
  stack: ProjectStack;
  className?: string;
}) {
  if (stack === 'kotlin') {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path d="M3 3h18L12 12l9 9H3V3z" fill="currentColor" className="text-violet-500" />
      </svg>
    );
  }
  if (stack === 'java') {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path
          d="M9 17c-2.5.7-2.5 2 1.5 2.3 3.5.3 5.5-.4 6-1.2M10 13.5c-2 .5-1.8 1.5 1.2 1.7 2.8.2 4.3-.3 4.8-.9M12.5 3c1.5 2-1.8 3.2-.5 5.2M15.2 4.5c1 1.4-1.2 2.4-.2 3.8M7 10h9.5a2.5 2.5 0 010 5H16"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="text-amber-500"
        />
      </svg>
    );
  }
  if (stack === 'flutter') {
    return (
      <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
        <path d="M14.5 2L4 12.5l3.2 3.2L20.9 2H14.5z" fill="currentColor" className="text-sky-400" />
        <path d="M14.5 11.5L9.2 16.8l3.2 3.2 2.1-2.1 5.4-5.4h-5.4z" fill="currentColor" className="text-sky-500" />
        <path d="M12.4 20l2.1 2h6.4l-5.3-5.2-3.2 3.2z" fill="currentColor" className="text-sky-600" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5M13.5 5.5l-3 13"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="text-emerald-500"
      />
    </svg>
  );
}
