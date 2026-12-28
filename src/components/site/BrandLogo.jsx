import { Link } from 'react-router-dom';

export default function BrandLogo({ className = '', markClassName = 'h-8 w-8', wordmark = true }) {
  return (
    <Link to="/" className={`flex min-w-0 max-w-full items-center gap-2.5 group ${className}`}>
      <div
        className={`relative ${markClassName} rounded-lg bg-gradient-to-br from-electric to-teal flex items-center justify-center shrink-0`}
      >
        <div className="absolute inset-0.5 rounded-md bg-graphite flex items-center justify-center">
          <span className="font-display font-bold text-sm text-electric">C</span>
        </div>
      </div>
      {wordmark && (
        <span className="min-w-0 whitespace-nowrap font-display text-lg font-bold tracking-tight [font-size:min(1.125rem,6.5vw)]">
          CRYP2<span className="text-electric">BUS</span>
        </span>
      )}
      <span className="sr-only">Cryp2bus home</span>
    </Link>
  );
}
