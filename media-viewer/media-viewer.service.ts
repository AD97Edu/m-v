import { Injectable } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import heic2any from 'heic2any';
import { imageTypes, Media, mediaTypes, mimeTypes } from '../../types/multimedia-viewer.type';
import { MatDialogConfig } from '@angular/material/dialog';

export interface MediaSourceOptions {
  useGoogleViewerForBase64Docs?: boolean;
}

@Injectable({ providedIn: 'root' })
export class MediaViewerService {
  private readonly base64Regex = /^([0-9a-zA-Z/+]*={0,2})$/;

  constructor(
    private readonly sanitizer: DomSanitizer
  ) { }

  public normalizeMedia(media: Media): Media {
    const extension = media.extension?.toLowerCase();
    const typeId = media.typeId ?? imageTypes[extension || ''] ?? imageTypes.qr;
    return { ...media, extension, typeId };
  }

  public createMediaObject(source?: string): Media | null {
    if (!source) return null;

    let extension = '';

    if (source.startsWith('data:image/')) {
      const mimeMatch = source.match(/^data:image\/(.+?);base64,/);
      if (mimeMatch) {
        extension = mimeMatch[1].toLowerCase();
        if (extension === 'jpeg') extension = 'jpg';
        if (extension === 'svg+xml') extension = 'svg';
      } else {
        extension = 'jpg';
      }
    } else if (this.isBase64(source) && source.length > 50) {
      extension = 'jpg';
    } else {
      const cleanUrl = source.split('?')[0];
      const urlParts = cleanUrl.split('.');
      extension = urlParts.length > 1 ? urlParts.pop()?.toLowerCase() || 'qr' : 'qr';
    }

    if (!imageTypes[extension]) extension = 'qr';

    return {
      url: source,
      typeId: imageTypes[extension] || imageTypes.qr,
      extension
    };
  }

  public isBase64(str?: string): boolean {
    if (!str) return false;
    try {
      return this.base64Regex.test(str) && btoa(atob(str)) === str;
    } catch (err) {
      return false;
    }
  }

  public async convertHeic(media: Media): Promise<void> {
    if (!media?.extension || media.extension.toLowerCase() !== 'heic') return;

    const blob = await this.buildHeicBlob(media);
    const convertedBlob = await heic2any({ blob, toType: 'image/jpeg', quality: 0.9 }) as Blob;
    const convertedUrl = await this.blobToDataURL(convertedBlob);

    media.url = convertedUrl;
    media.typeId = 1;
    media.extension = 'jpg';
  }

  public getMediaSource(media: Media, options: MediaSourceOptions = {}): SafeResourceUrl {
    if (this.isBase64(media.url)) {
      switch (media.typeId) {
        case 1:
          return this.sanitizer.bypassSecurityTrustResourceUrl(`data:image/*;base64,${media.url}`);
        case 2: {
          const videoMime = mimeTypes[media.extension?.toLowerCase() || 'mp4'] || 'video/mp4';
          return this.sanitizer.bypassSecurityTrustResourceUrl(`data:${videoMime};base64,${media.url}`);
        }
        case 3: {
          const audioMime = mimeTypes[media.extension?.toLowerCase() || 'mp3'] || 'audio/mpeg';
          return this.sanitizer.bypassSecurityTrustResourceUrl(`data:${audioMime};base64,${media.url}`);
        }
        case 4: {
          const fileUrl = this.getFileTypeBase64(media.url, media.extension || 'pdf');
          return this.sanitizer.bypassSecurityTrustResourceUrl(`https://docs.google.com/gview?url=${fileUrl}&embedded=true`);
        }
        default:
          return this.sanitizer.bypassSecurityTrustResourceUrl(media.url);
      }
    }

    if (media.typeId === 4 && media.extension?.toLowerCase() === 'pdf') {
      const encodedUrl = encodeURIComponent(media.url);
      const gviewUrl = `https://docs.google.com/gview?url=${encodedUrl}&embedded=true`;
      return this.sanitizer.bypassSecurityTrustResourceUrl(gviewUrl);
    }

    return this.sanitizer.bypassSecurityTrustResourceUrl(media.url);
  }

  public getImageZoomUrl(media: Media): string {
    return this.isBase64(media.url) ? `data:image/*;base64,${media.url}` : media.url;
  }

  public getAltText(media?: Media): string {
    if (!media) return '';
    if (media.extension?.toLowerCase() === 'heic') {
      return 'Error al convertir imagen HEIC. Descargar para visualizar.';
    }
    return `Contenido de tipo ${media.extension || 'desconocido'}`;
  }

  public getFileTypeBase64(base64: string, fileExtension?: string): string {
    const mimeType = mimeTypes[fileExtension?.toLowerCase() || ''] || 'application/octet-stream';
    return `data:${mimeType};base64,${base64}`;
  }

  public hasMultipleMedias(medias?: Media[]): boolean {
    return (medias?.length || 0) > 1;
  }

  public getTotalItems(medias?: Media[]): number {
    return medias?.length || 0;
  }

  public shouldShowZoomControls(media?: Media | null): boolean {
    return media?.typeId === mediaTypes.IMAGE || media?.typeId === mediaTypes.VIDEO;
  }

  public shouldShowHelpText(media?: Media | null): boolean {
    return media?.typeId === mediaTypes.IMAGE;
  }

  public clampScale(currentScale: number, delta: number, min = 1, max = 5): number {
    const nextScale = currentScale + delta;
    return Math.max(min, Math.min(max, Number(nextScale.toFixed(2))));
  }

  public normalizeRotation(rotation: number, delta: number): number {
    const nextRotation = rotation + delta;
    return ((nextRotation % 360) + 360) % 360;
  }

  public needsHeicConversion(media?: Media | null): boolean {
    return !!media?.extension && media.extension.toLowerCase() === 'heic';
  }

  public getNextIndex(currentIndex: number, medias: Media[], step: number): number {
    if (!Array.isArray(medias) || medias.length === 0) return 0;
    const total = medias.length;
    return (currentIndex + step + total) % total;
  }

  public getTransformStyle(translateX: number, translateY: number, scale: number, rotation: number): string {
    return `translate(${translateX}px, ${translateY}px) scale(${scale}) rotate(${rotation}deg)`;
  }

  public canDragMedia(media?: Media | null): boolean {
    return media?.typeId === mediaTypes.IMAGE;
  }

  private async buildHeicBlob(media: Media): Promise<Blob> {
    if (this.isBase64(media.url)) {
      const byteString = atob(media.url);
      const ab = new ArrayBuffer(byteString.length);
      const ia = new Uint8Array(ab);
      for (let i = 0; i < byteString.length; i++) ia[i] = byteString.charCodeAt(i);
      return new Blob([ab], { type: 'image/heic' });
    }

    const response = await fetch(media.url);
    return await response.blob();
  }

  private blobToDataURL(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
  }

  /**
   * Este método devuelve la configuración necesaria para abrir un el visor en pantalla completa
   * Podemos pasarle esta config al fullScreenMediaViewerComponent al abrirlo con MatDialog.open()
   * 
   * @returns {MatDialogConfig} Objeto de configuración para MatDialog
   * 
   * @example
   * ```typescript
   * const mediaList: Media[] = [ ... ]; // Array of media items to display
   * const config = this.mediaViewerService.getDialogConfig();
   * config.data = { medias: mediaList };
   * this.dialog.open(FullscreenMediaViewerComponent, config);
   * ```
   */
  public getDialogConfig(): MatDialogConfig {
    const dialogConfig: MatDialogConfig = {};
    dialogConfig.panelClass = ['media-viewer-modal-dialog'];
    dialogConfig.width = '100vw';
    dialogConfig.height = '100vh';
    dialogConfig.maxWidth = '100vw';
    dialogConfig.maxHeight = '100vh';
    dialogConfig.backdropClass = 'backdrop-class';
    dialogConfig.hasBackdrop = true;
    dialogConfig.autoFocus = false;
    dialogConfig.restoreFocus = false;

    return dialogConfig;
  }
}
