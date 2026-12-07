import { useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { CommandPalette } from '@/components/CommandPalette/CommandPalette';
import { useNavStyle } from '@/lib/navStyle';
import { Sidebar } from '@/layouts/sidebar/Sidebar';
import { ClassicSidebar } from '@/layouts/sidebar/ClassicSidebar';
import { Topbar } from '@/layouts/headers/Topbar';
import { PageChromeContext } from '@/layouts/headers/PageChrome';
import { MainContent } from '@/layouts/content/MainContent';
import { PageTitleManager } from '@/layouts/head/PageTitleManager';
import { useAuth } from '@/lib/auth';
import { Alert, AlertDescription } from '@/components/ui';
import { t } from '@/i18n';

/**
 * The authenticated shell: a persistent nav rail, a fixed topbar, and the
 * routed page below it. Below md the rail becomes a drawer toggled from the
 * topbar.
 *
 * The shell knows nothing about individual routes. Width, padding and scrolling
 * belong to the page, which picks one of `layouts/shared` — so adding a
 * full-page surface never means editing this file. (It used to match pathnames
 * here, which meant every new board had to be registered.)
 *
 * There are two side menus and the user picks one (Profile → Side menu). This is
 * the only place that choice is read: both take the same two props and set their
 * own width, so swapping them needs nothing else from the shell.
 */
export function AppLayout() {
  const { navStyle } = useNavStyle();
  const [mobileOpen, setMobileOpen] = useState(false);
  // Callback refs: the slots must exist before a page can portal into them, and
  // a plain ref wouldn't re-render to hand them down.
  const [crumbEl, setCrumbEl] = useState<HTMLElement | null>(null);
  const [crumbActionsEl, setCrumbActionsEl] = useState<HTMLElement | null>(null);
  const [actionsEl, setActionsEl] = useState<HTMLElement | null>(null);
  const { pathname } = useLocation();
  // A role deleted out from under someone leaves them with no permissions, and
  // an empty-looking app with no reason given. Say what happened.
  const { user } = useAuth();
  const roleMissing = !!user && user.roleName === null;

  return (
    <PageTitleManager>
      <CommandPalette />
      <div className="flex min-h-[100dvh] sm:h-[100dvh] sm:overflow-hidden">
        {navStyle === 'classic' ? (
          <ClassicSidebar mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />
        ) : (
          <Sidebar mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />
        )}

        {/* Dimmed backdrop behind the mobile drawer */}
        {mobileOpen && (
          <div
            className="fixed inset-0 z-30 bg-black/50 md:hidden"
            onClick={() => setMobileOpen(false)}
            aria-hidden
          />
        )}

        <div className="flex min-w-0 flex-1 flex-col">
          <Topbar
            onOpenMenu={() => setMobileOpen(true)}
            crumbRef={setCrumbEl}
            crumbActionsRef={setCrumbActionsEl}
            actionsRef={setActionsEl}
          />

          <PageChromeContext.Provider
            value={{ crumb: crumbEl, crumbActions: crumbActionsEl, actions: actionsEl }}
          >
            <MainContent>
              {/* Keyed by route so navigating away from a crash recovers. */}
              {roleMissing && (
                // The same centred column every page uses, so it lines up
                // with the content below rather than running to the edge.
                <div className="mx-auto w-full max-w-[1200px] shrink-0 px-4 pt-4 md:px-8">
                  <Alert variant="warning">
                    <AlertDescription>{t('roles.noRoleBanner')}</AlertDescription>
                  </Alert>
                </div>
              )}
              <ErrorBoundary resetKey={pathname}>
                <Outlet />
              </ErrorBoundary>
            </MainContent>
          </PageChromeContext.Provider>
        </div>
      </div>
    </PageTitleManager>
  );
}
