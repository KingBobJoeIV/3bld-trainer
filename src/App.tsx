/**
 * Application shell.
 *
 * Routing is by hash (`src/app/router.ts`); screens are:
 *   `#/`          the home menu
 *   `#/settings`  settings
 *   `#/<id>`      the trainer registered under that id
 * Anything else redirects to home.
 *
 * The global help modal lives here, so `?` works on every screen. Each screen
 * renders inside an error boundary keyed by route, so a crash shows a way back
 * and navigating clears it.
 */

import { useEffect } from 'react';
import './App.css';
import { HelpModal, HelpProvider } from './components';
import { getTrainerByPath } from './trainers/registry';
import ErrorBoundary from './app/ErrorBoundary';
import HomePage from './app/HomePage';
import SettingsPage from './app/SettingsPage';
import { HOME_PATH, SETTINGS_PATH, navigate, useRoute } from './app/router';

function Screen() {
  const route = useRoute();

  const trainer = route.path === HOME_PATH ? undefined : getTrainerByPath(route.path);
  const known =
    route.path === HOME_PATH || route.path === SETTINGS_PATH || trainer !== undefined;

  // Unknown route -> home.
  useEffect(() => {
    if (!known) navigate(HOME_PATH, undefined, { replace: true });
  }, [known, route.path]);

  if (route.path === SETTINGS_PATH) return <SettingsPage />;
  if (trainer) {
    const Trainer = trainer.component;
    // `key` remounts the drill when its query string changes, so a deep link
    // into a differently-configured session always starts clean.
    return <Trainer key={`${trainer.id}?${route.params.toString()}`} />;
  }
  return <HomePage />;
}

export function App() {
  const route = useRoute();
  return (
    <HelpProvider>
      <div className="app">
        <ErrorBoundary key={route.path}>
          <Screen />
        </ErrorBoundary>
        <HelpModal />
      </div>
    </HelpProvider>
  );
}

export default App;
