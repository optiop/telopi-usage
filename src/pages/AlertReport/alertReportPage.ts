import { EmbeddedScene, SceneAppPage, SceneFlexItem, SceneFlexLayout, SceneReactObject } from '@grafana/scenes';
import { AlertReportView } from './AlertReportView';
import { prefixRoute } from '../../utils/utils.routing';
import { ROUTES } from '../../constants';

const makePage = (routePath: string) =>
  new SceneAppPage({
    title: 'Alert report',
    url: prefixRoute(ROUTES.AlertReport),
    routePath,
    subTitle: 'Your alerts in the last 30 days: which ones help you, and which ones need a look.',
    getScene: () =>
      new EmbeddedScene({
        body: new SceneFlexLayout({
          children: [new SceneFlexItem({ body: new SceneReactObject({ component: AlertReportView }) })],
        }),
      }),
  });

export const alertReportPage = makePage(ROUTES.AlertReport);

/** The same page where Grafana mounts it at its own address, not the app's; see AppRoutes. */
export const alertReportAlone = makePage('');
