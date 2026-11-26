import { db } from '../src/lib/db';
import { HttpError } from '../src/lib/http';
import { logFailure } from '../src/lib/log';
import { seedDemo } from '../src/features/users';

seedDemo(process.env.DEMO_PASSWORD)
  .then(() => console.log('Demo accounts and Sasin fixtures are ready.'))
  .finally(() => db.$disconnect())
  .catch((error: unknown) => {
    const code = error instanceof HttpError ? error.code : undefined;
    const reason = code === 'demo_scope' || code === 'demo_configuration' ? code : undefined;
    logFailure('demo.seed', error, reason);
    process.exitCode = 1;
  });
