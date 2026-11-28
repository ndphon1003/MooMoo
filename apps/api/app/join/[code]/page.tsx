import { formatCode, normalizeCode } from '@/features/groups';

export const dynamic = 'force-dynamic';

// GR-03: an invite link opened outside the app (Zalo, Messenger, a browser). The page reveals
// nothing about the group, since links travel; it shows the code and hands over to the app,
// which asks the member to sign in and shows the group before joining.
export default async function JoinPage({ params }: { params: Promise<{ code: string }> }) {
  const code = normalizeCode(decodeURIComponent((await params).code));
  return (
    <main style={{ padding: 24, maxWidth: 420, margin: '0 auto', textAlign: 'center' }}>
      <h1 style={{ color: '#a3005f' }}>MooMoo</h1>
      {code ? (
        <>
          <p>Bạn được mời vào một nhóm trên MooMoo.</p>
          <p style={{ fontSize: 28, fontWeight: 700, letterSpacing: 2 }}>{formatCode(code)}</p>
          <p>
            <a
              href={`moomoo://join/${code}`}
              style={{
                display: 'inline-block',
                background: '#a3005f',
                color: '#fff',
                padding: '12px 24px',
                borderRadius: 12,
                textDecoration: 'none',
                fontWeight: 600,
              }}
            >
              Mở trong app MooMoo
            </a>
          </p>
          <p style={{ color: '#666' }}>
            Không mở được? Vào app, chọn &ldquo;Nhập mã mời&rdquo; ở Trang chủ rồi nhập mã trên.
          </p>
        </>
      ) : (
        <p>Link mời không hợp lệ. Hãy xin người mời gửi lại link.</p>
      )}
    </main>
  );
}
