'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { money } from './client';
import { Card, ErrorText, messageOf, useAction } from './WebDemo';
import type { Api } from './WebDemo';
import type { Bill, GroupDetail, Menu, Order, Plan } from './types';
import styles from './web.module.css';

export function PlanWork({ api, plan, tab, refresh }: {
  api: Api;
  plan: Plan;
  tab: 'chat' | 'bills';
  refresh: () => Promise<void>;
}) {
  const base = '/api/plans/' + plan.id;
  const buyer = plan.myMemberId === plan.buyerMemberId;
  const [menus, setMenus] = useState<Menu[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [bills, setBills] = useState<Bill[]>([]);
  const [members, setMembers] = useState<GroupDetail['members']>([]);
  const [showMenu, setShowMenu] = useState(false);
  const [showOrder, setShowOrder] = useState(false);
  const [raw, setRaw] = useState('');
  const [merchant, setMerchant] = useState('');
  const [menuFile, setMenuFile] = useState<File | null>(null);
  const [billFile, setBillFile] = useState<File | null>(null);
  const [phase, setPhase] = useState('');
  const [loadError, setLoadError] = useState('');
  const [selectedOrder, setSelectedOrder] = useState('');
  const [selectedBill, setSelectedBill] = useState('');
  const billUpload = useRef<{ file: File; orderId: string; requestId: string } | null>(null);
  const uploadedMenu = useRef<{ file: File; imageId: string } | null>(null);
  const { busy, error, run } = useAction();
  const load = useCallback(async () => {
    try {
      const [m, o, g] = await Promise.all([
        api<{ menus: Menu[] }>(base + '/menus'),
        api<{ orders: Order[] }>(base + '/orders'),
        api<GroupDetail>('/api/groups/' + plan.groupId),
      ]);
      setMenus(m.menus);
      setOrders(o.orders);
      setMembers(g.members);
      if (tab === 'bills') {
        const result = await api<{ bills: Bill[] }>(base + '/bills');
        setBills(result.bills);
      }
      setLoadError('');
    } catch (cause) {
      setLoadError(messageOf(cause));
    }
  }, [api, base, plan.groupId, tab]);
  useEffect(() => { void load(); }, [load, plan.stage, plan.orderId, plan.confirmedOrderId]);
  const order = orders.find((o) => o.id === selectedOrder) ?? orders.find((o) => o.id === plan.orderId) ?? orders.find((o) => o.id === plan.confirmedOrderId) ?? orders[0];
  const confirmedOrder = orders.find((o) => o.id === plan.confirmedOrderId && o.status === 'CONFIRMED');
  const bill = bills.find((b) => b.id === selectedBill) ?? bills[0];
  const name = (memberId: string) => members.find((m) => m.memberId === memberId)?.displayName ?? 'Thành viên';

  function act(label: string, action: () => Promise<void>) {
    void run(async () => {
      setPhase(label);
      try {
        await action();
      } finally {
        setPhase('');
        await load();
        await refresh();
      }
    });
  }

  function generate() {
    if (!plan.aiConsent) {
      if (!plan.canChangeAiConsent) {
        window.alert('Cần chủ nhóm cho phép AI đọc chat trước.');
        return;
      }
      if (!window.confirm('Cho phép trợ lý AI đọc nội dung chat trong kế hoạch để tổng hợp đơn?')) return;
    }
    act('Trợ lý đang lên đơn…', async () => {
      if (!plan.aiConsent) await api('/api/groups/' + plan.groupId + '/ai-consent', { method: 'PATCH', body: { aiConsent: true } });
      const endpoint = order?.status === 'DRAFT' ? base + '/orders/' + order.id + '/regenerate' : base + '/orders/generate';
      const result = await api<{ order?: Order; persisted: boolean }>(endpoint, { method: 'POST', body: {} });
      if (!result.persisted || !result.order) throw new Error('Đơn chưa được lưu.');
      setSelectedOrder(result.order.id);
      setShowOrder(true);
    });
  }

  return <>
    <ErrorText error={error || loadError} />
    {phase && <p role="status">{phase}</p>}
    {tab === 'chat' ? <>
      <Card>
        <div className={styles.row}><h2 className={styles.grow}>Menu</h2><button className={styles.secondary} onClick={() => setShowMenu(!showMenu)}>{showMenu ? 'Đóng' : menus.length ? 'Xem menu' : '+ Thêm menu'}</button></div>
        {showMenu && <>
          {menus.map((menu) => <section key={menu.id}><strong>{menu.merchantName ?? 'Menu'}</strong>{menu.items.filter((item) => item.isAvailable).map((item) => <div className={styles.row} key={item.id}><p className={styles.grow}>{item.name}</p><span>{money(item.basePrice)}</span></div>)}</section>)}
          <label>Ảnh menu<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(e) => setMenuFile(e.target.files?.[0] ?? null)} /></label>
          <button disabled={busy || !menuFile} onClick={() => act('Trợ lý đang đọc menu…', async () => {
            if (!menuFile) return;
            if (menuFile.size > 3500000) throw new Error('Ảnh vượt quá 3,5 MB.');
            if (uploadedMenu.current?.file !== menuFile) {
              const form = new FormData();
              form.append('image', menuFile);
              const result = await api<{ imageId: string }>(base + '/menu-images', { method: 'POST', body: form });
              uploadedMenu.current = { file: menuFile, imageId: result.imageId };
            }
            await api(base + '/menus/extract', { method: 'POST', body: { imageIds: [uploadedMenu.current.imageId] } });
            uploadedMenu.current = null;
            setMenuFile(null);
          })}>Đọc ảnh menu</button>
          <label>Tên quán<input value={merchant} onChange={(e) => setMerchant(e.target.value)} /></label>
          <label>Nhập menu bằng chữ<textarea rows={4} value={raw} onChange={(e) => setRaw(e.target.value)} /></label>
          <button className={styles.secondary} disabled={busy || !raw.trim()} onClick={() => act('Đang lưu menu…', async () => {
            const result = await api<{ menu: unknown; errors: { line: number }[] }>(base + '/menus/text', { method: 'POST', body: { rawText: raw, merchantName: merchant.trim() || null } });
            if (result.errors.length) throw new Error('Kiểm tra dòng menu: ' + result.errors.map((e) => e.line).join(', '));
            setRaw('');
          })}>Lưu menu</button>
        </>}
      </Card>
      <Card>
        <h2>Trợ lý AI lên đơn</h2>
        {buyer && <button disabled={busy || !menus.some((m) => m.processingStatus === 'READY')} onClick={generate}>{order?.status === 'DRAFT' ? 'Tổng hợp lại đơn' : 'Tổng hợp đơn'}</button>}
        {order && <button className={styles.secondary} onClick={() => setShowOrder(!showOrder)}>{showOrder ? 'Đóng đơn' : order.status === 'CONFIRMED' ? 'Xem đơn đã duyệt' : 'Xem đơn nháp'}</button>}
        {showOrder && order && <>
          {order.items.map((item) => <div key={item.id}><small>{name(item.memberId)}</small><div className={styles.row}><strong className={styles.grow}>{item.quantity} × {item.itemName}</strong><span>{money(item.totalPrice)}</span></div><small>{item.selectedOptions.map((o) => o.name).join(', ')} {item.note}</small></div>)}
          {order.ambiguities.filter((a) => a.status === 'OPEN').map((a) => <p className={styles.error} key={a.id}>{a.question}</p>)}
          <h2>Tạm tính: {money(order.subtotal)}</h2>
          {buyer && order.status === 'DRAFT' && <button disabled={busy || !order.revision || order.processingStatus !== 'READY' || order.hasNewMessages || !order.items.length || order.ambiguities.some((a) => a.status === 'OPEN')} onClick={() => {
            if (window.confirm('Xác nhận đơn hàng này?')) act('Đang xác nhận…', async () => {
              await api(base + '/orders/' + order.id + '/confirm', { method: 'POST', body: { expectedRevision: order.revision } });
            });
          }}>Xác nhận đơn</button>}
        </>}
      </Card>
    </> : <>
      <Card>
        <h2>Hóa đơn</h2>
        {buyer && confirmedOrder && <>
          <label>Thêm hóa đơn<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(e) => setBillFile(e.target.files?.[0] ?? null)} /></label>
          <button disabled={busy || !billFile} onClick={() => act('Đang tải hóa đơn…', async () => {
            if (!billFile) return;
            if (billFile.size > 3500000) throw new Error('Ảnh vượt quá 3,5 MB.');
            if (billUpload.current?.file !== billFile || billUpload.current.orderId !== confirmedOrder.id) {
              billUpload.current = { file: billFile, orderId: confirmedOrder.id, requestId: crypto.randomUUID() };
            }
            const form = new FormData();
            form.append('image', billFile);
            const result = await api<Bill>(base + '/bills/image?orderId=' + confirmedOrder.id + '&requestId=' + billUpload.current.requestId, { method: 'POST', body: form });
            setSelectedBill(result.id);
            setBillFile(null);
            billUpload.current = null;
            setPhase('Trợ lý đang đọc hóa đơn…');
            await api(base + '/bills/' + result.id + '/extract', { method: 'POST', body: {} });
          })}>Tải ảnh và đọc hóa đơn</button>
        </>}
        {!confirmedOrder && <small>Cần xác nhận đơn trước khi thêm hóa đơn.</small>}
        {bills.map((b) => <button className={styles.secondary} key={b.id} onClick={() => setSelectedBill(b.id)}>{b.merchantName ?? 'Hóa đơn'} · {money(b.totalAmount)}</button>)}
      </Card>
      {bill && <Card>
        <h2>{bill.merchantName ?? 'Chi tiết hóa đơn'}</h2>
        {bill.items.map((item) => <div className={styles.row} key={item.id}><p className={styles.grow}>{item.quantity} × {item.itemName}</p><strong>{money(item.totalAmount)}</strong></div>)}
        <p>Tạm tính: {money(bill.subtotal)}</p><p>Giảm giá: {money(bill.totalDiscount)}</p><p>Phí: {money(bill.totalFee)}</p><h2>Thực trả: {money(bill.totalAmount)}</h2>
        {buyer && bill.status === 'DRAFT' && <>
          <button disabled={busy} className={styles.secondary} onClick={() => act('Trợ lý đang đọc hóa đơn…', async () => { await api(base + '/bills/' + bill.id + '/extract', { method: 'POST', body: {} }); })}>Đọc lại hóa đơn</button>
          <button disabled={busy || bill.processingStatus !== 'READY'} onClick={() => act('Đang đối soát hóa đơn…', async () => { await api(base + '/bills/' + bill.id + '/reconcile', { method: 'POST', body: { expectedRevision: bill.revision } }); })}>Đối soát và chia tiền</button>
        </>}
        {bill.discrepancies.filter((d) => d.status === 'OPEN').map((d) => <p className={styles.error} key={d.id}>Cần kiểm tra: {d.type}</p>)}
        {bill.duplicateCandidates.length > 0 && <p className={styles.error}>Có hóa đơn nghi trùng. Cần kiểm tra trên app.</p>}
        {bill.splits.length > 0 && <h2>Chia tiền</h2>}
        {bill.splits.map((split) => <div className={styles.row} key={split.memberId}><span className={styles.grow}>{name(split.memberId)}</span><strong>{money(split.finalAmount)}</strong></div>)}
        {buyer && bill.status === 'DRAFT' && <button disabled={busy || bill.splitStatus !== 'READY' || bill.discrepancies.some((d) => d.status === 'OPEN') || bill.duplicateCandidates.length > 0 || !bill.splits.length} onClick={() => {
          if (window.confirm('Đã kiểm tra hóa đơn và số tiền từng người?')) act('Đang xác nhận hóa đơn…', async () => {
            await api(base + '/bills/' + bill.id + '/confirm', { method: 'POST', body: { expectedRevision: bill.revision, reviewed: true, resolutions: [] } });
          });
        }}>Xác nhận chia tiền</button>}
      </Card>}
    </>}
    <button className={styles.link} disabled={busy} onClick={() => void load()}>Làm mới dữ liệu</button>
  </>;
}
