import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Blocks, Building, LayoutDashboard } from 'lucide-react';
import { SplecLogo, SplecMark } from '@/components/brand';
import { cn } from '@/lib/utils';

const VALUE_POINTS = [
  {
    icon: LayoutDashboard,
    title: 'Run the whole business in one place',
    body: 'CRM, projects, tasks, people and GST-ready invoicing share one source of truth.',
  },
  {
    icon: Building,
    title: 'Built for multiple businesses',
    body: 'Switch between companies instantly, each with isolated data and role-based access.',
  },
  {
    icon: Blocks,
    title: 'Connected to the tools you already use',
    body: 'Bring in Jira, GitHub, Slack and Razorpay — with sync status you can trust.',
  },
];

export interface AuthLayoutProps {
  children: ReactNode;
  /** Small link in the top-right corner, e.g. "Don't have an account? Sign up". */
  aside?: ReactNode;
  /** Wider form column (used by the registration wizard). */
  wide?: boolean;
}

export function AuthLayout({ children, aside, wide }: AuthLayoutProps) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <BrandPanel />
      <div className="flex min-h-dvh flex-col">
        <div className="flex items-center justify-between gap-4 px-6 py-5 sm:px-10">
          <Link to="/login" className="rounded-md lg:invisible" aria-label="Splec Business Suite">
            <SplecLogo />
          </Link>
          {aside && <div className="text-sm text-muted-foreground">{aside}</div>}
        </div>
        <main className="flex flex-1 items-center justify-center px-6 pb-12 sm:px-10">
          <div className={cn('w-full animate-fade-in', wide ? 'max-w-lg' : 'max-w-sm')}>{children}</div>
        </main>
        <footer className="px-6 pb-6 text-center text-xs text-muted-foreground sm:px-10">
          © {new Date().getFullYear()} Splec · <a className="hover:text-foreground" href="mailto:support@splec.app">Support</a>
        </footer>
      </div>
    </div>
  );
}

function BrandPanel() {
  return (
    <aside className="brand-gradient relative hidden overflow-hidden text-white lg:flex lg:flex-col lg:justify-between lg:p-10 xl:p-14">
      <div aria-hidden className="bg-grid absolute inset-0 [mask-image:radial-gradient(ellipse_at_top_left,black_20%,transparent_70%)]" />
      <div aria-hidden className="absolute -bottom-32 -right-24 size-[28rem] rounded-full bg-violet-400/20 blur-3xl" />
      <div className="relative flex items-center gap-3">
        <SplecMark className="size-9 shadow-lg shadow-black/20" />
        <div className="leading-none">
          <p className="text-lg font-semibold tracking-tight">Splec</p>
          <p className="mt-1 text-[11px] font-medium uppercase tracking-[0.16em] text-white/60">Business Suite</p>
        </div>
      </div>

      <div className="relative max-w-lg space-y-10">
        <h2 className="text-3xl font-semibold leading-[1.15] tracking-tight xl:text-4xl">
          One platform. Multiple businesses.
          <span className="block text-white/70">Connected tools. Complete visibility.</span>
        </h2>
        <ul className="space-y-6">
          {VALUE_POINTS.map(({ icon: Icon, title, body }) => (
            <li key={title} className="flex gap-4">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/15 backdrop-blur">
                <Icon className="size-5" />
              </span>
              <div className="space-y-1">
                <p className="font-medium">{title}</p>
                <p className="text-sm leading-relaxed text-white/65">{body}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>

      <p className="relative text-xs text-white/50">Made for software teams, IT service companies and agencies.</p>
    </aside>
  );
}

/** Heading block used at the top of every auth form. */
export function AuthHeading({ title, description }: { title: ReactNode; description?: ReactNode }) {
  return (
    <div className="mb-7 space-y-1.5">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {description && <p className="text-sm text-muted-foreground">{description}</p>}
    </div>
  );
}
