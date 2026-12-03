import { WebDemo } from '@/web/WebDemo';
import styles from '@/web/web.module.css';

export default function WebPage() {
  return (
    <main className={styles.viewport}>
      <WebDemo />
    </main>
  );
}
