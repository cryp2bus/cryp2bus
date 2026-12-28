import { useEffect } from "react";
import { Outlet, useLocation } from "react-router-dom";
import SiteHeader from "@/components/site/SiteHeader";
import SiteFooter from "@/components/site/SiteFooter";

// Titles of the prerendered public pages, so client-side navigation shows the same tab title as a direct load (QA V82).
// Legal pages set their own title from the document; blog pages are left to the blog.
const PAGE_TITLES = {
  '/': 'Cryp2bus — Crypto Services for Businesses',
  '/apply': 'Apply for a business account · Cryp2bus',
  '/exchange': 'Buy and sell crypto for your business · Cryp2bus',
  '/invoice-payments': 'Invoice settlement for businesses · Cryp2bus',
  '/otc': 'OTC quotes for companies · Cryp2bus',
  '/markets': 'Market reference prices · Cryp2bus',
  '/how-it-works': 'How it works · Cryp2bus',
  '/pricing': 'Pricing · Cryp2bus',
  '/security': 'Compliance & onboarding · Cryp2bus',
  '/about': 'Built for Businesses That Need Crypto Infrastructure · Cryp2bus',
  '/faq': 'Frequently Asked Questions · Cryp2bus',
};

export default function SiteLayout() {
  const { pathname } = useLocation();
  useEffect(() => {
    const key = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
    const title = PAGE_TITLES[key];
    if (title) document.title = title;
  }, [pathname]);
  return (
    <div className="min-h-screen flex flex-col">
      <SiteHeader />
      <main className="flex-1">
        <Outlet />
      </main>
      <SiteFooter />
    </div>
  );
}
