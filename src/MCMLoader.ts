import * as THREE from 'three';
import { buildMeshGroup, MaterialResolver, MCMLoaderOptions } from './geometry';
import { parseMeshFile } from './parser';

/**
 * Three.js loader for `cmdrf/molecular-meshfile` (.mcm / .mmf) binary mesh files.
 * Compatible with Three.js r125 and newer (`three >= 0.125.0`).
 */
export class MCMLoader extends THREE.Loader {
  public options: MCMLoaderOptions;

  constructor(manager?: THREE.LoadingManager, options: MCMLoaderOptions = {}) {
    super(manager);
    this.options = { ...options };
  }

  /**
   * Update loader options (merged with existing options).
   */
  public setOptions(options: MCMLoaderOptions): this {
    this.options = { ...this.options, ...options };
    return this;
  }

  /**
   * Configure a material map or resolver callback for `IndexBufferInfo.material` names.
   */
  public setMaterials(materials: MaterialResolver | undefined): this {
    this.options = { ...this.options, materials };
    return this;
  }

  /**
   * Load a `.mcm` / `.mmf` file from a URL and parse it into a `THREE.Group`.
   */
  public load(
    url: string,
    onLoad: (group: THREE.Group) => void,
    onProgress?: (event: ProgressEvent<EventTarget>) => void,
    onError?: (event: unknown) => void
  ): void {
    const loader = new THREE.FileLoader(this.manager);
    loader.setPath(this.path);
    loader.setResponseType('arraybuffer');
    loader.setRequestHeader(this.requestHeader);
    loader.setWithCredentials(this.withCredentials);

    loader.load(
      url,
      (data) => {
        try {
          if (!(data instanceof ArrayBuffer)) {
            throw new Error('MCMLoader expected an ArrayBuffer response');
          }
          onLoad(this.parse(data));
        } catch (err) {
          if (onError) {
            onError(err);
          } else {
            console.error(err);
          }
          this.manager.itemError(url);
        }
      },
      onProgress,
      onError
    );
  }

  /**
   * Promise-based wrapper around `load()`.
   */
  public loadAsync(
    url: string,
    onProgress?: (event: ProgressEvent<EventTarget>) => void
  ): Promise<THREE.Group> {
    return new Promise((resolve, reject) => {
      this.load(url, resolve, onProgress, reject);
    });
  }

  /**
   * Parse an already-loaded `ArrayBuffer` (or `ArrayBufferView`) into a `THREE.Group`.
   */
  public parse(data: ArrayBuffer | ArrayBufferView): THREE.Group {
    let arrayBuffer: ArrayBuffer;
    if (data instanceof ArrayBuffer) {
      arrayBuffer = data;
    } else if (data.buffer instanceof ArrayBuffer) {
      arrayBuffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
    } else {
      const copy = new Uint8Array(data.byteLength);
      copy.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
      arrayBuffer = copy.buffer;
    }
    const parsed = parseMeshFile(arrayBuffer);
    return buildMeshGroup(parsed, this.options);
  }
}
