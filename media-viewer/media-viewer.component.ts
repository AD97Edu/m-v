import { CommonModule } from "@angular/common";
import { AfterViewInit, ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, Inject, Input, OnChanges, OnDestroy, OnInit, Optional, SimpleChanges, ViewChild } from "@angular/core";
import { MAT_DIALOG_DATA, MatDialog, MatDialogConfig, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from "@angular/material/icon";
import { SafeResourceUrl } from "@angular/platform-browser";
import { Router, RouterModule } from "@angular/router";
import { GlobalConfigurationService } from "@Core/services/configuration/global-configuration.service";
import { LogisticConfigurationService } from "@Core/services/configuration/logistic-configuration.service";
import { QRCodeComponent } from "angularx-qrcode";
import { NgxImageZoomModule } from "ngx-image-zoom";
import { imageTypes, Media, mediaTypes } from "../../types/multimedia-viewer.type";
import { FullscreenMediaViewerComponent } from "./fullscreen-media-viewer/fullscreen-media-viewer.component";
import { MediaViewerService } from "./media-viewer.service";

@Component({
  selector: 'app-media-viewer',
  templateUrl: 'media-viewer.component.html',
  styleUrls: ['media-viewer.component.scss'],
  standalone: true,
  imports: [CommonModule, MatDialogModule, RouterModule, MatIconModule, QRCodeComponent, NgxImageZoomModule],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class MediaViewerComponent implements OnInit, OnDestroy, OnChanges, AfterViewInit {
  readonly mediaTypes = mediaTypes;

  @ViewChild('imageWrapper') imageWrapperRef: ElementRef<HTMLDivElement> | undefined;

  /** 
   * URL o base64 de la imagen principal a mostrar en el visor.
   * Esta es la única imagen que se mostrará en el componente visor.
   * Si es un QR, simplemente pasar el scanData en vez de la URL.
   */
  @Input() labelImage: string = '';

  /**
   * @deprecated Input deprecada.
   */
  @Input() labelImageMetadata: string;

  /**
   * @deprecated Input deprecada.
   */
  @Input() labelImageRotationAngle: number;

  /**
   * Altura fija para el contenedor de la imagen. Solo para el modo !isSummary
   * Si no se define, el tamaño es autoajustable.
   */
  @Input() height: number;

  /**
   * Ancho fijo para el contenedor de la imagen. Solo para el modo !isSummary
   * Si no se define, el tamaño es autoajustable.
   */
  @Input() width: number;

  /**
   * Mejor utilizar el input 'mediaUrls' para pasar múltiples medios.
   * Ya que es capaz de detectar las extensiones y tipos de medios automáticamente a partir de las URLs.
   * Array de objetos Media que representa los medios a mostrar en el visor.
   * Cada objeto contiene la URL, tipo de medio (imagen, video, documento, QR, etc.) y extensión.
   * Este input permite pasar múltiples medios para navegación en el visor de pantalla completa.
   */
  @Input() data: Media[] = [];

  /**
   * Modo resumen, usado para mostrar versiones pequeñas del contenido
   * Marcar como true si se quiere usar el visor dentro de un summary
   */
  @Input() isSummary: boolean = false;

  /**
   * @deprecated Input deprecada.
   */
  @Input() saveRotationAngle: (rotationAngle: number, mediaId: string, rEnDocumentId: string) => void;

  /**
   * @deprecated Input deprecada.
   */
  @Input() currentMediaId: string;

  /**
   * @deprecated Input deprecada.
   */
  @Input() rEnDocumentId: string;

  /**
   * @deprecated Input deprecada.
   */
  @Input() updateMediaRotationInService: (mediaId: string, rotationAngle: number) => void;

  /**
   * @deprecated Input deprecada.
   */
  @Input() saveRotationAngleSync: (rotationAngle: number, mediaId: string, rEnDocumentId: string) => void;

  /**
   * @deprecated Input deprecada.
   */
  @Input() handleBeforeUnload: (
    hasRotated: boolean,
    rotationAngle: number,
    currentMediaId: string,
    rEnDocumentId: string
  ) => void;

  /**
   * Lista de URLs de medios que se mostrarán en el visor de pantalla completa.
   * Estas imágenes NO se muestran en el visor principal, solo al expandir.
   */
  @Input() mediaUrls: string[] = [];

  /**
   * @deprecated Input deprecada.
   */
  @Input() labelImageExtension: string;

  /**
   * Si es true, el fondo del visor en pantalla completa será invisible.
   */
  @Input() invisibleBackdrop: boolean = false;

  initialMediaIndex: number = 0;
  qrData: string
  text: string
  title: string
  currentIndex: number = 0;
  rotationAngle: number = 0;
  hasRotated: boolean = false;
  imageScale: number = 1;
  previousMediaId: string = null;
  isLoadingHeic: boolean = false;
  isSummaryMediaLoading: boolean = true;
  summaryImageLoadError: boolean = false;
  private mediaSourceCache: Map<string, SafeResourceUrl> = new Map();
  private imgElementRef: HTMLImageElement | null = null;
  private imgLoadHandler: (() => void) | null = null;

  constructor(
    private readonly dialog: MatDialog,
    @Optional() @Inject(MAT_DIALOG_DATA) public dataDialog: any,
    @Optional() public dialogRef: MatDialogRef<MediaViewerComponent>,
    public globalConfigurationService: GlobalConfigurationService,
    public logisticConfigurationService: LogisticConfigurationService,
    public router: Router,
    private readonly mediaViewerService: MediaViewerService,
    private cdr: ChangeDetectorRef
  ) { }

  ngOnDestroy(): void {
    if (this.imgElementRef && this.imgLoadHandler) this.imgElementRef.removeEventListener('load', this.imgLoadHandler);
    this.mediaSourceCache.clear();
  }

  ngAfterViewInit(): void {
    this.setupImageLoadListener();
  }

  private setupImageLoadListener(): void {
    setTimeout(() => {
      if (this.imgElementRef && this.imgLoadHandler) {
        this.imgElementRef.removeEventListener('load', this.imgLoadHandler);
      }

      const imgElement = this.imageWrapperRef?.nativeElement?.querySelector('img') as HTMLImageElement | null;
      if (imgElement) {
        this.imgElementRef = imgElement;
        this.imgLoadHandler = () => this.calculateImageScale();

        if (imgElement.complete && imgElement.naturalWidth > 0) {
          this.calculateImageScale();
        }
        imgElement.addEventListener('load', this.imgLoadHandler);
      } else {
        this.imgElementRef = null;
        this.imgLoadHandler = null;
      }
    }, 100);
  }

  private calculateImageScale(): void {
    if (!this.isRotatedSideways) {
      this.imageScale = 1;
      this.cdr.detectChanges();
      return;
    }

    const wrapper = this.imageWrapperRef?.nativeElement;
    if (!wrapper) this.imageScale = 1;

    const imgElement = wrapper.querySelector('img') as HTMLImageElement;
    if (!imgElement || imgElement.clientWidth === 0 || imgElement.clientHeight === 0) {
      this.imageScale = 1;
      return;
    }

    const imgWidth = imgElement.clientWidth;
    const imgHeight = imgElement.clientHeight;
    const containerWidth = this.width || wrapper.clientWidth || wrapper.parentElement?.clientWidth || window.innerWidth * 0.9;
    const containerHeight = this.height || Math.min(window.innerHeight - 200, imgWidth);
    const rotatedWidth = imgHeight;
    const rotatedHeight = imgWidth;
    const scaleX = containerWidth / rotatedWidth;
    const scaleY = containerHeight / rotatedHeight;

    this.imageScale = Math.min(scaleX, scaleY, 1);
    this.cdr.detectChanges();
  }

  get isRotatedSideways(): boolean {
    const normalizedAngle = this.rotationAngle % 360;
    return normalizedAngle === 90 || normalizedAngle === 270;
  }

  getImageTransformStyle(): { [key: string]: string } {
    let transform = `rotate(${this.rotationAngle}deg)`;
    if (this.isRotatedSideways && this.imageScale < 1) transform += ` scale(${this.imageScale})`;
    
    return {
      'transform': transform,
      'transform-origin': 'center center'
    };
  }

  ngOnInit() {
    this.calculateInitialMediaIndex();
    this.rotationAngle = this.labelImageRotationAngle || 0;
    let processedMedias = [];
    if (this.dataDialog) {
      if (this.dataDialog.length) {
        for (const media of this.dataDialog) {
          if (media.extension) processedMedias.push(this.validateDataArray(media));
          else processedMedias.push(media);
        }
        this.data = processedMedias;
      }
    }
    if (this.labelImage) this.data = this.validateData(this.labelImage);

    if (Array.isArray(this.data) && this.data.length > 0) {
      this.data.forEach((media: Media) => {
        if (this.mediaViewerService.needsHeicConversion(media)) this.convertHeicIfNeeded(media);
      });
    }

    this.cdr.detectChanges();
  }

  get currentMedia(): Media | undefined { return this.data?.[this.currentIndex]; }

  get labelMedia(): Media | undefined { return this.data?.[0]; }

  get hasMultipleMedias(): boolean { return this.mediaViewerService.hasMultipleMedias(this.data); }

  rotateRight(): void {
    this.rotationAngle = this.rotationAngle + 90;
    this.hasRotated = true;
    
    setTimeout(() => this.calculateImageScale(), 50);
    this.cdr.detectChanges();
  }

  getImageZoomUrl(media: Media): string { return this.mediaViewerService.getImageZoomUrl(media); }

  async convertHeicIfNeeded(media: Media): Promise<void> {
    if (!this.mediaViewerService.needsHeicConversion(media)) return;

    this.isLoadingHeic = true;
    this.cdr.detectChanges();

    try {
      await this.mediaViewerService.convertHeic(media);
    } finally {
      this.isLoadingHeic = false;
      this.cdr.detectChanges();
    }
  }

  getMediaSource(media: Media): SafeResourceUrl {
    const cacheKey = `${media.url}_${media.typeId}_${media.extension}`;

    if (this.mediaSourceCache.has(cacheKey)) return this.mediaSourceCache.get(cacheKey)!;

    const source = this.mediaViewerService.getMediaSource(media, { useGoogleViewerForBase64Docs: true });

    this.mediaSourceCache.set(cacheKey, source);
    return source;
  }

  expandFullscreen(index?: number): void {
    let fullscreenMedias: Media[] = [];
    if (this.mediaUrls && this.mediaUrls.length > 0) {
      fullscreenMedias = this.mediaUrls.map(url => {
        const urlWithoutParams = url.split('?')[0];
        const extension = urlWithoutParams.split('.').pop()?.toLowerCase();
        const typeId = imageTypes[extension || ''] || imageTypes.qr;
        return { url, typeId, extension };
      });
    } else if (Array.isArray(this.data)) {
      fullscreenMedias = this.data.map((media: Media) => ({
        url: media.url,
        typeId: media.typeId,
        extension: media.extension
      }));
    }

    const startIndex = typeof index === 'number' ? index : (this.initialMediaIndex || this.currentIndex);
    const dialogConfig: MatDialogConfig = {
      data: {
        medias: fullscreenMedias,
        currentIndex: startIndex,
        invisibleBackdrop: this.invisibleBackdrop
      },
      hasBackdrop: true,
      autoFocus: false,
      restoreFocus: false
    };

    const serviceDialogConfig = this.mediaViewerService.getDialogConfig();
    Object.assign(dialogConfig, serviceDialogConfig);

    this.dialog.open(FullscreenMediaViewerComponent, dialogConfig);
  }

  closeDialog(): void { if (this.dialogRef) this.dialogRef.close(); }

  ngOnChanges(changes: SimpleChanges): void {
  const labelImageChange = changes['labelImage'];
  const mediaUrlsChange = changes['mediaUrls'];
  const currentMediaIdChange = changes['currentMediaId'];
  const rotationChange = changes['labelImageRotationAngle'];

  if ((labelImageChange && !labelImageChange.firstChange) || mediaUrlsChange) this.calculateInitialMediaIndex();
  if (currentMediaIdChange) this.previousMediaId = currentMediaIdChange.previousValue;
  if (rotationChange) this.rotationAngle = this.labelImageRotationAngle || 0;
  if (this.labelImage && labelImageChange && !labelImageChange.firstChange) this.data = this.validateData(this.labelImage);
  if (labelImageChange || currentMediaIdChange || rotationChange) this.hasRotated = false;
  if (labelImageChange && !labelImageChange.firstChange) {
    this.summaryImageLoadError = false;
    this.isSummaryMediaLoading = true;
  }
  
  this.cdr.detectChanges();
}

  validateData(rEnDocumentMedia: any) {
    const mediaArray: { url: string; typeId: number }[] = [];
    const mediaObject = this.mediaViewerService.createMediaObject(rEnDocumentMedia);
    if (mediaObject) mediaArray.push(mediaObject);

    return mediaArray;
  }

  validateDataArray(rEnDocumentMedia: any) {
    return this.mediaViewerService.normalizeMedia(rEnDocumentMedia);
  }

  trackByIndex(index: number): number { return index; }

  onVideoMetadataLoaded(event: Event): void {
    const video = event.target as HTMLVideoElement;
    if (video && video.readyState >= 1) video.currentTime = 0.1;
  }

  onSummaryMediaLoaded(): void {
    this.isSummaryMediaLoading = false;
    this.cdr.detectChanges();
  }

  onSummaryImageError(): void {
    this.summaryImageLoadError = true;
    this.isSummaryMediaLoading = false;
    this.cdr.detectChanges();
  }

  getAltText(media: Media): string { return this.mediaViewerService.getAltText(media); }

  private calculateInitialMediaIndex(): void {
    if (!this.labelImage || !this.mediaUrls || this.mediaUrls.length === 0) {
      this.initialMediaIndex = 0;
      return;
    }

    const index = this.mediaUrls.findIndex(url => url === this.labelImage);
    this.initialMediaIndex = index !== -1 ? index : 0;
  }
}