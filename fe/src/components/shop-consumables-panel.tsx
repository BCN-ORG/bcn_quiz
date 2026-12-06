'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle,
  Coins,
  Gift,
  Lightning,
  ShieldCheck,
  Sparkle,
  WarningCircle,
} from '@phosphor-icons/react';
import {
  questsShopApi,
  type ConsumableType,
  type MysteryChestRollResult,
  type ShopInventory,
} from '@/lib/quests-shop';
import { playChestSfx, triggerCelebrationBurst } from '@/lib/sound-effects';
import { ConfirmDialog } from '@/components/ui';

export function ShopConsumablesPanel({
  coinBalance,
  onBalanceOrUnlockChanged,
}: {
  coinBalance: number;
  onBalanceOrUnlockChanged?: () => void;
}) {
  const [inventory, setInventory] = useState<ShopInventory | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastRoll, setLastRoll] = useState<MysteryChestRollResult['roll'] | null>(
    null,
  );
  const [toast, setToast] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<
    | { kind: 'CHEST'; x: number; y: number }
    | { kind: 'CONSUMABLE'; itemType: ConsumableType; name: string; price: number; x: number; y: number }
    | null
  >(null);

  const [loadFailed, setLoadFailed] = useState(false);

  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      const inv = await questsShopApi.getInventory();
      setInventory(inv);
    } catch (err) {
      setLoadFailed(true);
      setError(
        err instanceof Error ? err.message : 'Không tải được kho vật phẩm.',
      );
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleBuyConsumable = async (
    itemType: ConsumableType,
    x: number,
    y: number,
  ) => {
    if (busyKey) return;
    setBusyKey(itemType);
    setError(null);
    setToast(null);
    try {
      const idem = `consumable:${itemType}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
      const res = await questsShopApi.purchaseConsumable(itemType, idem);
      playChestSfx();
      triggerCelebrationBurst(x, y);
      setToast(
        itemType === 'STREAK_FREEZE'
          ? `Đã mua Khiên Giữ Chuỗi (hiện có ${res.quantity} khiên).`
          : 'Đã kích hoạt Thẻ Nhân Đôi XP (+24 giờ)!',
      );
      await load();
      onBalanceOrUnlockChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể mua vật phẩm.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleOpenChest = async (x: number, y: number) => {
    if (busyKey) return;
    setBusyKey('MYSTERY_CHEST');
    setError(null);
    setToast(null);
    try {
      const idem = `mystery:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
      const res = await questsShopApi.openMysteryChest(idem);
      setLastRoll(res.roll);
      playChestSfx();
      triggerCelebrationBurst(x, y);
      await load();
      onBalanceOrUnlockChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể mở Rương Bí Ẩn.');
    } finally {
      setBusyKey(null);
    }
  };

  if (!inventory) {
    return loadFailed ? (
      <div style={{ padding: '16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <span style={{ color: 'var(--danger)', fontSize: 13.5 }}>
          {error || 'Không tải được kho vật phẩm.'}
        </span>
        <button type="button" className="button secondary btn-sm" onClick={() => void load()}>
          Thử lại
        </button>
      </div>
    ) : (
      <div style={{ padding: '20px', color: '#94a3b8', fontSize: 13 }}>
        Đang tải kho vật phẩm...
      </div>
    );
  }

  const chestCost = inventory.mysteryChest.costCoins;
  const pityPct = Math.min(
    100,
    Math.round(
      (inventory.mysteryChest.pityCount /
        Math.max(1, inventory.mysteryChest.pityThreshold)) *
        100,
    ),
  );

  return (
    <div className="sc-wrap">
      {error ? (
        <div role="alert" className="arena-notice arena-notice--error">
          <WarningCircle size={18} weight="fill" />
          <span>{error}</span>
        </div>
      ) : null}

      {toast ? (
        <div className="arena-notice arena-notice--success">
          <CheckCircle size={18} weight="fill" />
          <span>{toast}</span>
        </div>
      ) : null}

      {/* Mystery Chest Hero Box */}
      <section className="sc-chest-hero">
        <div className="sc-chest-top">
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, maxWidth: 520 }}>
            <div className="sc-chest-icon">
              <Gift size={26} weight="fill" />
            </div>
            <div>
              <strong style={{ fontSize: 17, color: '#ffffff', fontFamily: 'var(--font-display)' }}>
                Rương Bí Ẩn BCN Arena
              </strong>
              <p style={{ margin: '3px 0 0', fontSize: 13, color: '#cbd5e1', lineHeight: 1.45 }}>
                Mở ngẫu nhiên Khung/Mảnh trang bị hiếm, Thẻ 2x XP hoặc Khiên giữ chuỗi. Trùng đồ hoàn ngay{' '}
                <strong style={{ color: '#fde047' }}>
                  {inventory.mysteryChest.duplicateRefundCoins} Coin
                </strong>
                .
              </p>
            </div>
          </div>

          <button
            type="button"
            className="rpg-evo-buy-btn"
            disabled={busyKey !== null || coinBalance < chestCost}
            onClick={(e) =>
              setPendingAction({ kind: 'CHEST', x: e.clientX, y: e.clientY })
            }
          >
            <Sparkle size={16} weight="fill" />
            {busyKey === 'MYSTERY_CHEST'
              ? 'Đang mở rương…'
              : coinBalance < chestCost
                ? `Thiếu ${chestCost - coinBalance} Coin`
                : `Mở Rương · ${chestCost} Coin`}
          </button>
        </div>

        <div className="sc-pity-wrap">
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 8,
              fontSize: 12,
            }}
          >
            <span style={{ color: '#fde047', fontWeight: 700 }}>
              Bảo hiểm Pity: {inventory.mysteryChest.pityCount}/
              {inventory.mysteryChest.pityThreshold}
            </span>
            <span style={{ color: '#94a3b8' }}>
              Chắc chắn nhận trang bị hiếm chưa sở hữu ở lượt thứ{' '}
              {inventory.mysteryChest.pityThreshold}
            </span>
          </div>
          <div className="sp-hero-progress__bar" style={{ height: 7 }}>
            <div
              className="arena-progress__fill arena-progress__fill--gold"
              style={{ width: `${pityPct}%` }}
            />
          </div>
        </div>

        {lastRoll ? (
          <div
            style={{
              position: 'relative',
              zIndex: 1,
              padding: '12px 15px',
              borderRadius: 12,
              background: 'rgba(15, 23, 42, 0.78)',
              border: '1px solid rgba(56, 189, 248, 0.5)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 7,
                fontSize: 14,
                fontWeight: 800,
                color: '#fde047',
              }}
            >
              <Sparkle size={17} weight="fill" />
              Bạn nhận được: {lastRoll.rewardLabel}
            </span>
            {lastRoll.isDuplicate ? (
              <span style={{ fontSize: 12.5, color: '#86efac', fontWeight: 700 }}>
                Đã sở hữu → Hoàn +{lastRoll.refundCoins} Coin
              </span>
            ) : null}
          </div>
        ) : null}
      </section>

      {/* Consumables Grid */}
      <div className="sc-consumables-grid">
        {inventory.catalog.map((item) => {
          const isFreeze = item.itemType === 'STREAK_FREEZE';
          const maxed =
            isFreeze &&
            inventory.streakFreezeCount >= inventory.maxStreakFreeze;
          return (
            <article key={item.itemType} className="sc-item-card">
              <div style={{ display: 'grid', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div
                    className={`arena-kpi-icon ${
                      isFreeze ? 'arena-kpi-icon--emerald' : 'arena-kpi-icon--amber'
                    }`}
                  >
                    {isFreeze ? (
                      <ShieldCheck size={24} weight="fill" />
                    ) : (
                      <Lightning size={24} weight="fill" />
                    )}
                  </div>
                  <div>
                    <strong style={{ fontSize: 15, color: '#ffffff' }}>
                      {item.name}
                    </strong>
                    <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 2 }}>
                      {isFreeze
                        ? `Đang có: ${inventory.streakFreezeCount}/${inventory.maxStreakFreeze}`
                        : inventory.xpBoostActive
                          ? `Đang bật đến ${new Date(inventory.xpBoostActiveUntil!).toLocaleString('vi-VN')}`
                          : 'Chưa kích hoạt'}
                    </div>
                  </div>
                </div>
                <p style={{ margin: 0, fontSize: 13, color: '#cbd5e1', lineHeight: 1.5 }}>
                  {item.description}
                </p>
              </div>

              <button
                type="button"
                className="rpg-evo-buy-btn"
                disabled={
                  busyKey !== null || maxed || coinBalance < item.priceCoins
                }
                onClick={(e) =>
                  setPendingAction({
                    kind: 'CONSUMABLE',
                    itemType: item.itemType,
                    name: item.name,
                    price: item.priceCoins,
                    x: e.clientX,
                    y: e.clientY,
                  })
                }
              >
                <Coins size={15} weight="fill" />
                {busyKey === item.itemType
                  ? 'Đang mua…'
                  : maxed
                    ? 'Đã đạt tối đa'
                    : coinBalance < item.priceCoins
                      ? `Thiếu ${item.priceCoins - coinBalance} Coin`
                      : `Mua · ${item.priceCoins} Coin`}
              </button>
            </article>
          );
        })}
      </div>

      <ConfirmDialog
        open={Boolean(pendingAction)}
        title={
          pendingAction?.kind === 'CHEST'
            ? 'Xác nhận mở Rương Bí Ẩn'
            : `Xác nhận mua ${pendingAction?.name ?? 'vật phẩm'}`
        }
        message={
          pendingAction?.kind === 'CHEST'
            ? `Mở 1 Rương Bí Ẩn với chi phí ${chestCost} Coin?`
            : pendingAction
              ? `Mua "${pendingAction.name}" với giá ${pendingAction.price} Coin?`
              : ''
        }
        confirmLabel={
          pendingAction?.kind === 'CHEST'
            ? `Mở Rương (${chestCost} Coin)`
            : pendingAction
              ? `Thanh toán ${pendingAction.price} Coin`
              : 'Xác nhận'
        }
        busy={busyKey !== null}
        onCancel={() => setPendingAction(null)}
        onConfirm={() => {
          if (!pendingAction) return;
          const action = pendingAction;
          setPendingAction(null);
          if (action.kind === 'CHEST') {
            void handleOpenChest(action.x, action.y);
          } else {
            void handleBuyConsumable(action.itemType, action.x, action.y);
          }
        }}
      />
    </div>
  );
}
