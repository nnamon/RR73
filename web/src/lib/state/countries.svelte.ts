/**
 * The country file for the screens. It loads when the page is idle, after the first read here;
 * markup and derived values that read it update by themselves once it has.
 */
import { reference, type DxccIndex } from '../reference';

let file = $state.raw<DxccIndex | null>(reference.loadedCountries());
let loading = false;

/** The country file, or null until it has loaded. After a failed load the next read tries again. */
export function countryFile(): DxccIndex | null {
  if (!file && !loading) {
    loading = true;
    void reference.warm().then(() => {
      loading = false;
      file = reference.loadedCountries();
    });
  }
  return file;
}
