import React from 'react';
import { Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { SceneApp, SceneAppPage, useSceneApp } from '@grafana/scenes';
import { AppRootProps } from '@grafana/data';
import { PluginPropsContext } from '../../utils/utils.plugin';
import { prefixRoute } from '../../utils/utils.routing';
import { OLD_ROUTES, ROUTES } from '../../constants';
import { alertReportAlone, alertReportPage } from '../../pages/AlertReport/alertReportPage';
import { savingsAlone, savingsPage } from '../../pages/Savings/savingsPage';
import { usagePage } from '../../pages/Usage/usagePage';

const getSceneApp = () => makeSceneApp([usagePage, alertReportPage, savingsPage]);
/** Pages that may get a place of their own in Grafana's menu. */
const ALONE: Partial<Record<string, () => SceneApp>> = {
  [prefixRoute(ROUTES.AlertReport)]: () => makeSceneApp([alertReportAlone]),
  [prefixRoute(ROUTES.Savings)]: () => makeSceneApp([savingsAlone]),
};

function makeSceneApp(pages: SceneAppPage[]) {
  return new SceneApp({
    pages,
    urlSyncOptions: {
      updateUrlOnInit: true,
      createBrowserHistorySteps: true,
    },
  });
}

function AppWithScenes({ app }: { app: () => SceneApp }) {
  const scene = useSceneApp(app);

  return <scene.Component model={scene} />;
}

/** Old links (Cardinality) and the bare app path go to the Usage page. */
export function AppRoutes() {
  const { pathname } = useLocation();
  const { '*': rest } = useParams();
  // Moved to another part of Grafana's menu (navigation.app_standalone_pages), a page gets a route of its own. Its
  // address is then used up before it gets here, which looks like the bare app path.
  const alone = rest ? undefined : ALONE[pathname.replace(/\/$/, '')];
  if (alone) {
    return <AppWithScenes key={pathname} app={alone} />;
  }
  return (
    <Routes>
      {Object.entries(OLD_ROUTES).map(([from, to]) => (
        <Route key={from} path={`${from}/*`} element={<Navigate to={prefixRoute(to)} replace />} />
      ))}
      <Route index element={<Navigate to={prefixRoute(ROUTES.Usage)} replace />} />
      <Route path="*" element={<AppWithScenes app={getSceneApp} />} />
    </Routes>
  );
}

function App(props: AppRootProps) {
  return (
    <PluginPropsContext.Provider value={props}>
      <AppRoutes />
    </PluginPropsContext.Provider>
  );
}

export default App;
