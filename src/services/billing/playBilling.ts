/**
 * Google Play Billing via @capgo/native-purchases (Capacitor).
 * Flow: getProducts → purchaseProduct → verifyGooglePurchase (Edge) → unlock.
 */

import { Capacitor } from '@capacitor/core';
import {
  verifyGooglePurchase,
  activateDevPlan,
  restorePurchases,
  type PlanId,
} from './subscriptionApi';
import { verifyGoogleCoinPurchase, restoreGoogleCoinPurchases, type CoinPack } from './coinApi';
import { track } from '../analytics/events';

export interface PurchaseResult {
  ok: boolean;
  message?: string;
  plan?: PlanId;
  expiresAt?: string;
}

export interface CoinPurchaseResult {
  ok: boolean;
  message?: string;
  coins?: number;
  awarded?: number;
}

const PRODUCT_BY_PLAN: Record<string, string> = {
  plus_monthly: 'qaddaha_plus_monthly',
  host_pro: 'qaddaha_host_pro',
  host_max: 'qaddaha_host_max_monthly',
};

const PLAN_BY_PRODUCT: Record<string, PlanId> = {
  qaddaha_plus_monthly: 'plus_monthly',
  qaddaha_host_pro: 'host_pro',
  qaddaha_host_max_monthly: 'host_max',
};

async function loadNativePurchases(): Promise<any | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    const mod = await import('@capgo/native-purchases');
    return mod.NativePurchases ?? mod.default ?? mod;
  } catch (e) {
    console.warn('[billing] native-purchases not available', e);
    return null;
  }
}

export async function initBilling(): Promise<void> {
  const NP = await loadNativePurchases();
  if (!NP) return;
  try {
    if (typeof NP.setup === 'function') {
      await NP.setup({});
    }
  } catch (e) {
    console.warn('[billing] setup', e);
  }
}

export async function getNativeProducts(productIdentifiers = Object.values(PRODUCT_BY_PLAN)) {
  const NP = await loadNativePurchases();
  if (!NP?.getProducts) return [];
  try {
    const res = await NP.getProducts({ productIdentifiers });
    return res?.products ?? res ?? [];
  } catch {
    return [];
  }
}

export async function purchasePlan(plan: PlanId): Promise<PurchaseResult> {
  if (plan === 'free') return { ok: true, plan: 'free' };

  const productId = PRODUCT_BY_PLAN[plan];
  if (!productId) return { ok: false, message: 'منتج غير معروف' };

  track('ad_impression', { placement: 'billing_purchase_start', plan });

  if (Capacitor.isNativePlatform()) {
    const NP = await loadNativePurchases();
    if (!NP?.purchaseProduct) {
      return {
        ok: false,
        message:
          'إضافة الشراء غير مثبتة. نفّذ: npm i && npx cap sync android ثم أعد بناء APK.',
      };
    }

    try {
      const purchase = await NP.purchaseProduct({
        productIdentifier: productId,
        productType: 'subs',
      });

      const token =
        purchase?.purchaseToken ||
        purchase?.transactionReceipt ||
        purchase?.receipt ||
        purchase?.token;
      const orderId = purchase?.orderId || purchase?.transactionId;

      if (!token) {
        return { ok: false, message: 'لم يُرجع المتجر رمز شراء صالحاً' };
      }

      const verified = await verifyGooglePurchase({
        productId,
        purchaseToken: String(token),
        orderId: orderId ? String(orderId) : undefined,
      });

      try {
        if (NP.acknowledgePurchase && token) {
          await NP.acknowledgePurchase({ purchaseToken: String(token) });
        }
      } catch {
        /* optional */
      }

      return { ok: true, plan: verified.plan, expiresAt: verified.expiresAt };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/cancel/i.test(msg)) return { ok: false, message: 'تم إلغاء الشراء' };
      return { ok: false, message: msg };
    }
  }

  if (import.meta.env.VITE_ALLOW_DEV_BILLING === 'true') {
    try {
      const res = await activateDevPlan(plan);
      return { ok: true, plan: res.plan, expiresAt: res.expiresAt };
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : String(e) };
    }
  }

  return {
    ok: false,
    message:
      'الاشتراك عبر Google Play على تطبيق أندرويد فقط. للتجربة: VITE_ALLOW_DEV_BILLING=true مع ALLOW_DEV_BILLING على السيرفر.',
  };
}

export async function purchaseCoinPack(pack: CoinPack): Promise<CoinPurchaseResult> {
  if (!Capacitor.isNativePlatform()) {
    return { ok: false, message: 'شراء الكوين عبر Google Play على تطبيق أندرويد فقط.' };
  }
  const NP = await loadNativePurchases();
  if (!NP?.purchaseProduct) return { ok: false, message: 'إضافة الشراء غير مثبتة. نفّذ npx cap sync android ثم أعد البناء.' };
  try {
    const purchase = await NP.purchaseProduct({
      productIdentifier: pack.google_product_id,
      productType: 'inapp',
    });
    const token = purchase?.purchaseToken || purchase?.transactionReceipt || purchase?.receipt || purchase?.token;
    const orderId = purchase?.orderId || purchase?.transactionId;
    if (!token) return { ok: false, message: 'لم يُرجع المتجر رمز شراء صالحًا.' };
    const verified = await verifyGoogleCoinPurchase({
      packId: pack.pack_id,
      productId: pack.google_product_id,
      purchaseToken: String(token),
      orderId: orderId ? String(orderId) : undefined,
    });
    try {
      if (NP.consumePurchase && token) await NP.consumePurchase({ purchaseToken: String(token) });
      else if (NP.acknowledgePurchase && token) await NP.acknowledgePurchase({ purchaseToken: String(token) });
    } catch { /* server acknowledgement remains authoritative */ }
    return { ok: true, coins: verified.coins, awarded: verified.awarded };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/cancel/i.test(msg)) return { ok: false, message: 'تم إلغاء الشراء.' };
    return { ok: false, message: msg };
  }
}

export async function confirmNativePurchase(
  productId: string,
  purchaseToken: string,
  orderId?: string
): Promise<PurchaseResult> {
  try {
    const res = await verifyGooglePurchase({ productId, purchaseToken, orderId });
    return {
      ok: true,
      plan: res.plan ?? PLAN_BY_PRODUCT[productId],
      expiresAt: res.expiresAt,
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

export { PRODUCT_BY_PLAN, PLAN_BY_PRODUCT };

/** Restore subscriptions from Play Store and verify on server */
export async function restorePlanPurchases(): Promise<PurchaseResult> {
  if (!Capacitor.isNativePlatform()) {
    return { ok: false, message: 'الاستعادة من Google Play على أندرويد فقط' };
  }
  const NP = await loadNativePurchases();
  if (!NP?.restorePurchases && !NP?.getPurchases) {
    return { ok: false, message: 'إضافة المشتريات غير متاحة' };
  }
  try {
    const list = NP.restorePurchases ? await NP.restorePurchases() : await NP.getPurchases();
    const nativeItems = (list?.purchases || list || []) as Array<Record<string, unknown>>;
    const purchases = nativeItems.map((x) => ({
      productId: String(x.productIdentifier || x.productId || ''),
      purchaseToken: String(x.purchaseToken || x.transactionReceipt || x.token || ''),
    })).filter((x) => x.productId && x.purchaseToken);

    // Reconcile subscriptions and consumable coin packs independently. Both
    // server endpoints verify with Google before changing entitlements/wallet.
    const subscriptionItems = purchases.filter((x) => Boolean(PLAN_BY_PRODUCT[x.productId]));
    const coinItems = purchases.filter((x) => !PLAN_BY_PRODUCT[x.productId]);
    const results = await Promise.all([
      subscriptionItems.length ? restorePurchases(subscriptionItems) : Promise.resolve({ restored: [] as string[] }),
      coinItems.length ? restoreGoogleCoinPurchases(coinItems) : Promise.resolve({ restored: [] as Array<{ awarded: number }> , rejected: [] as Array<{ code: string }> }),
    ]);
    const restoredPlans = results[0].restored ?? [];
    const coinResult = results[1];
    const restoredCoins = coinResult.restored.reduce((sum, item) => sum + Number(item.awarded || 0), 0);
    const failures = coinResult.rejected.length;
    return {
      ok: failures === 0,
      message: `تمت مراجعة المشتريات: ${restoredPlans.length} اشتراك، ${coinResult.restored.length} حزمة عملات، ${restoredCoins} عملة مستعادة${failures ? `، وتعذر التحقق من ${failures} عملية` : ''}.`,
    };
  } catch (e) {
    return {
      ok: false,
      message: e instanceof Error
        ? 'تعذر الاتصال بخدمة التحقق. لم يتم منح استحقاق غير مؤكد؛ أعد المحاولة عند عودة الاتصال.'
        : 'تعذر استعادة المشتريات. أعد المحاولة عند عودة الاتصال.',
    };
  }
}
