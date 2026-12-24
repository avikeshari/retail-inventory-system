import { Shop } from '../../auth/models/shop.model.js';
import { evaluateAlerts } from './alerts.service.js';
import { logger } from '../../../config/logger.js';

export function startAlertEvaluatorWorker(intervalMs = 15 * 60 * 1000) {
  let stopped = false;
  let running = false;
  const run = async () => {
    if (stopped || running) return;
    running = true;
    try {
      const shops = await Shop.find({ status: 'ACTIVE' }).select('_id');
      for (const shop of shops) {
        if (stopped) break;
        try { await evaluateAlerts(shop._id); }
        catch (error) { logger.error({ err: error, shopId: String(shop._id) }, 'Alert evaluation failed for shop'); }
      }
    } catch (error) {
      logger.error({ err: error }, 'Alert evaluation worker failed');
    } finally { running = false; }
  };
  const timer = setInterval(run, intervalMs);
  timer.unref?.();
  run();
  return () => { stopped = true; clearInterval(timer); };
}
