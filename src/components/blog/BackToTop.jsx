import { useEffect, useState } from 'react';
import { ArrowUp } from 'lucide-react';

export const BLOG_PAGE_TITLE_ID = 'blog-page-title';

export default function BackToTop() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const onScroll = () => setVisible(window.scrollY > 420);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const handleClick = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    // Move keyboard focus to the page heading so the next Tab continues from
    // the top of the page instead of from this button, which hides after the
    // scroll and would otherwise send focus on to the footer.
    const title = document.getElementById(BLOG_PAGE_TITLE_ID);
    if (title) title.focus({ preventScroll: true });
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      className={`fixed bottom-6 right-6 z-[60] bg-electric text-graphite p-3 shadow-lg hover:scale-[1.04] active:scale-95 transition-all ${
        visible ? 'opacity-100' : 'opacity-0 pointer-events-none'
      }`}
      style={{ minWidth: 44, minHeight: 44 }}
      aria-label="Back to top"
      tabIndex={visible ? 0 : -1}
    >
      <ArrowUp size={18} />
    </button>
  );
}
