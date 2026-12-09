import { Component, type ReactNode } from 'react';
import { TriangleAlert } from 'lucide-react';

/**
 * Keeps a part of the page that draws data from another device (the tooth charts) from taking the whole page down: if drawing fails (or its code could not
 * be loaded), a calm line takes its place, or `fallback` when the caller has something better to show.
 */
export class Calm extends Component<{ children: ReactNode; note: string; fallback?: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    if (this.props.fallback) return this.props.fallback;
    return (
      <p className="flex items-center gap-2 text-[13.5px] text-ink-3" role="status">
        <TriangleAlert className="size-4 shrink-0" aria-hidden />
        {this.props.note}
      </p>
    );
  }
}
