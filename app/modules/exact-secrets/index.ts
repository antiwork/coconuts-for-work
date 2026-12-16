import { requireOptionalNativeModule } from 'expo';

// What the Exact app of the same bundle id kept (issue #793). Absent on the web and in a build without the module.
interface ExactSecrets {
  read(name: string): string | null;
  forget(name: string): void;
  attestationKeys(): string | null;
}

export default requireOptionalNativeModule<ExactSecrets>('ExactSecrets');
