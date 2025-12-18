import { AfterViewInit, Component, Inject, OnInit, OnDestroy, HostListener, ViewChild, ElementRef, ViewEncapsulation, NgZone } from '@angular/core';
import { CommonModule, DOCUMENT } from '@angular/common';
import { MAT_DIALOG_DATA, MatDialogRef, MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { SafeResourceUrl } from '@angular/platform-browser';
import { QRCodeComponent } from 'angularx-qrcode';
import { Media, FullscreenMediaData } from '../../../types/multimedia-viewer.type';
import { MediaViewerService } from '../media-viewer.service';
import { MediaViewerControlsComponent } from '../media-viewer-controls/media-viewer-controls.component';
import { mediaTypes } from '../../../types/multimedia-viewer.type';

@Component({
  selector: 'app-fullscreen-media-viewer',
  templateUrl: './fullscreen-media-viewer.component.html',
  styleUrls: ['./fullscreen-media-viewer.component.scss'],
  standalone: true,
  imports: [CommonModule, MatDialogModule, MatIconModule, MatButtonModule, QRCodeComponent, MediaViewerControlsComponent],
  encapsulation: ViewEncapsulation.None
})
export class FullscreenMediaViewerComponent implements OnInit, AfterViewInit, OnDestroy {
  @ViewChild('imageContainer', { static: false }) imageContainer!: ElementRef<HTMLDivElement>;
  @ViewChild('videoContainer', { static: false }) videoContainer!: ElementRef<HTMLDivElement>;
  @ViewChild('mediaImage', { static: false }) mediaImage!: ElementRef<HTMLImageElement>;
  @ViewChild('mediaVideo', { static: false }) mediaVideo!: ElementRef<HTMLVideoElement>;
  @ViewChild('pdfIframe', { static: false }) pdfIframe!: ElementRef<HTMLIFrameElement>;

  currentIndex = 0;
  medias: Media[] = [];
  mediaSrc: SafeResourceUrl | null = null;
  scale = 1;
  rotation = 0;
  translateX = 0;
  translateY = 0;
  isDragging = false;
  wasDragging = false;
  dragStartX = 0;
  dragStartY = 0;
  initialTranslateX = 0;
  initialTranslateY = 0;
  isFullscreen = false;
  convertingMediaIndexes: Set<number> = new Set();
  pdfLoadError = false;
  imageLoadError = false;
  isModalMode = true;
  invisibleBackdrop: boolean = false;
  showControls: boolean = true;
  displayMode: 'fit' | 'real' = 'fit';
  isReady: boolean = false;
  isMediaLoading: boolean = true;
  showLoadingSpinner: boolean = false;
  imageAlreadyAtRealSize: boolean = false;
  readonly mediaTypes = mediaTypes;

  private dragLimits = { minX: 0, maxX: 0, minY: 0, maxY: 0 };
  private resizeRequestId: number | null = null;
  private loadingSpinnerTimeout: ReturnType<typeof setTimeout> | null = null;
  private readonly ZOOM_STEP = 0.25;
  private readonly ROTATION_STEP = 90;
  private readonly MIN_VISIBLE_MARGIN = 100;
  private initialScrollLeft = 0;
  private initialScrollTop = 0;

  private wheelListenerRefs: { element: HTMLElement; handler: (e: WheelEvent) => void }[] = [];

  constructor(
    @Inject(MAT_DIALOG_DATA) public data: FullscreenMediaData,
    @Inject(DOCUMENT) private document: Document,
    public dialogRef: MatDialogRef<FullscreenMediaViewerComponent>,
    private readonly mediaViewerService: MediaViewerService,
    private readonly ngZone: NgZone,
  ) {
  }

  ngOnInit(): void {
    this.invisibleBackdrop = this.data?.invisibleBackdrop || false;
    this.medias = this.data.medias || [];
    this.currentIndex = this.data.currentIndex || 0;

    if (this.medias?.length) {
      this.medias.forEach((media: Media, index: number) => {
        if (this.mediaViewerService.needsHeicConversion(media)) {
          this.handleHeicConversion(media, index);
        }
      });
    }

    this.updateMediaSrc();
  }

  ngAfterViewInit(): void {
    this.scheduleDialogResize();
    this.setupWheelListeners();

    requestAnimationFrame(() => {
      this.setDialogReady();
    });

    const currentMedia = this.currentMedia;
    if (currentMedia && currentMedia.typeId !== mediaTypes.IMAGE && currentMedia.typeId !== mediaTypes.VIDEO) {
      this.isMediaLoading = false;
      this.showLoadingSpinner = false;
    } else {
      this.startLoadingSpinnerTimeout();
    }
  }

  ngOnDestroy(): void {
    this.removeWheelListeners();
    this.clearLoadingSpinnerTimeout();
    if (this.resizeRequestId) {
      cancelAnimationFrame(this.resizeRequestId);
      this.resizeRequestId = null;
    }
  }

  private setupWheelListeners(): void {
    this.removeWheelListeners();
    this.ngZone.runOutsideAngular(() => {
      const containers = [
        this.imageContainer?.nativeElement,
        this.videoContainer?.nativeElement
      ].filter(Boolean);

      containers.forEach(container => {
        if (container) {
          const handler = (event: WheelEvent) => this.handleWheel(event);
          container.addEventListener('wheel', handler, { passive: false });
          this.wheelListenerRefs.push({ element: container, handler });
        }
      });
    });
  }

  private removeWheelListeners(): void {
    this.wheelListenerRefs.forEach(({ element, handler }) => {
      element.removeEventListener('wheel', handler);
    });
    this.wheelListenerRefs = [];
  }

  private handleWheel(event: WheelEvent): void {
    if (!this.canInteract()) return;
    if (!this.mediaViewerService.canDragMedia(this.currentMedia!)) return;
    if (this.displayMode === 'real') {
      event.preventDefault();
      return;
    }
    
    event.preventDefault();

    const delta = event.deltaY > 0 ? -this.ZOOM_STEP : this.ZOOM_STEP;
    const newScale = this.mediaViewerService.clampScale(this.scale, delta);
    if (newScale !== this.scale) {
      this.ngZone.run(() => {
        const isZoomingOut = newScale < this.scale;
        if (isZoomingOut && Math.abs(newScale - 1.5) < 0.01) {
          this.resetPosition();
          this.scale = newScale;
        } else this.zoomAtPoint(event.clientX, event.clientY, newScale);
        this.scheduleDialogResize();
      });
    }
  }

  private zoomAtPoint(cursorX: number, cursorY: number, newScale: number): void {
    const container = this.imageContainer?.nativeElement || this.videoContainer?.nativeElement;
    if (!container) {
      this.scale = newScale;
      return;
    }

    const containerRect = container.getBoundingClientRect();
    const containerCenterX = containerRect.left + containerRect.width / 2;
    const containerCenterY = containerRect.top + containerRect.height / 2;

    const cursorRelX = cursorX - containerCenterX;
    const cursorRelY = cursorY - containerCenterY;

    const imageX = (cursorRelX - this.translateX) / this.scale;
    const imageY = (cursorRelY - this.translateY) / this.scale;

    const newTranslateX = cursorRelX - imageX * newScale;
    const newTranslateY = cursorRelY - imageY * newScale;

    this.scale = newScale;
    this.translateX = newTranslateX;
    this.translateY = newTranslateY;

    this.applyDragLimits();
  }

  @HostListener('document:fullscreenchange')
  @HostListener('document:webkitfullscreenchange')
  @HostListener('document:mozfullscreenchange')
  @HostListener('document:MSFullscreenChange')
  onFullscreenChange(): void {
    this.isFullscreen = !!this.document.fullscreenElement;
  }

  @HostListener('window:resize')
  onWindowResize(): void {
    this.scheduleDialogResize();
    this.checkIfImageFitsViewport();
  }

  @HostListener('document:keydown', ['$event'])
  handleKeydown(event: KeyboardEvent): void {
    const currentMedia = this.currentMedia;
    if (!currentMedia) return;

    if (event.key === 'Escape') {
      if (this.document.fullscreenElement) {
        this.exitFullscreen();
      } else {
        this.close();
      }
    } else if (event.key === 'ArrowLeft' && this.mediaViewerService.hasMultipleMedias(this.medias)) {
      this.prev();
    } else if (event.key === 'ArrowRight' && this.mediaViewerService.hasMultipleMedias(this.medias)) {
      this.next();
    } else if (event.key.toLowerCase() === 'r' && this.mediaViewerService.shouldShowZoomControls(currentMedia)) {
      this.rotateRight();
    } else if ((event.key === '+' || event.key === '=' || event.key === 'Add') && this.mediaViewerService.shouldShowZoomControls(currentMedia)) {
      this.zoomIn();
    } else if ((event.key === '-' || event.key === '_' || event.key === 'Subtract') && this.mediaViewerService.shouldShowZoomControls(currentMedia)) {
      this.zoomOut();
    } else if (event.key.toLowerCase() === 'f' && this.mediaViewerService.shouldShowZoomControls(currentMedia) && !this.imageAlreadyAtRealSize) {
      this.toggleDisplayMode();
    }
  }

  prev(): void {
    this.updateIndex(-1);
  }

  next(): void {
    this.updateIndex(1);
  }

  private updateIndex(step: number): void {
    if (!Array.isArray(this.medias) || this.medias.length === 0) return;
    this.currentIndex = this.mediaViewerService.getNextIndex(this.currentIndex, this.medias, step);
    this.resetTransform();
    this.pdfLoadError = false;
    this.imageLoadError = false;

    const currentMedia = this.currentMedia;
    
    if (currentMedia && (currentMedia.typeId === mediaTypes.IMAGE || currentMedia.typeId === mediaTypes.VIDEO)) {
      this.isMediaLoading = true;
      this.showLoadingSpinner = false;
      this.startLoadingSpinnerTimeout();
    } else {
      this.isMediaLoading = false;
      this.showLoadingSpinner = false;
      this.clearLoadingSpinnerTimeout();
    }

    if (currentMedia && this.mediaViewerService.needsHeicConversion(currentMedia)) {
      this.handleHeicConversion(currentMedia, this.currentIndex);
    }

    this.updateMediaSrc();
  }

  updateMediaSrc(): void {
    const media = this.currentMedia;
    if (media) {
      this.mediaSrc = this.mediaViewerService.getMediaSource(media);
      if (media.typeId === mediaTypes.DOCUMENT) setTimeout(() => this.checkPdfLoad(), 3000);
    } else {
      this.mediaSrc = null;
    }
    this.scheduleDialogResize();
  }

  onPdfLoad(): void {
    setTimeout(() => this.checkPdfLoad(), 3000);
  }

  checkPdfLoad(): void {
    if (!this.pdfIframe?.nativeElement) return;
    const iframe = this.pdfIframe.nativeElement;

    try {
      const iframeDoc = iframe.contentDocument || iframe.contentWindow?.document;

      if (iframeDoc && (!iframeDoc.body || !iframeDoc.body.children.length)) {
        this.pdfLoadError = true;
        return;
      }

      if (iframe.contentWindow?.location.href === 'about:blank') {
        this.pdfLoadError = true;
        return;
      }

      if (iframeDoc) this.pdfLoadError = false;
    } catch (e) {
      this.pdfLoadError = false;
    }
  }

  private canInteract(): boolean {
    const currentMedia = this.currentMedia;
    return !!currentMedia && this.mediaViewerService.shouldShowZoomControls(currentMedia);
  }

  zoomIn(): void {
    if (!this.canInteract()) return;
    this.scale = this.mediaViewerService.clampScale(this.scale, this.ZOOM_STEP);
    this.applyDragLimits();
    this.scheduleDialogResize();
  }

  zoomOut(): void {
    if (!this.canInteract()) return;
    const newScale = this.mediaViewerService.clampScale(this.scale, -this.ZOOM_STEP);
    /**
     * Cuando el zoom llega al 150%, la imagen se centra automáticamente
     * para mejorar la experiencia de usuario
     */
    const EPSILON = 0.01;
    if (Math.abs(newScale - 1.5) < EPSILON) this.resetPosition();
    this.scale = newScale;
    this.applyDragLimits();
    this.scheduleDialogResize();
  }

  rotateLeft(): void {
    if (!this.canInteract()) return;
    this.rotation -= this.ROTATION_STEP;
    this.scale = 1;
    this.resetPosition();
    this.applyDragLimits();
    this.scheduleDialogResize();
  }

  rotateRight(): void {
    if (!this.canInteract()) return;
    this.rotation += this.ROTATION_STEP;
    this.scale = 1;
    this.resetPosition();
    this.applyDragLimits();
    this.scheduleDialogResize();
  }

  resetTransform(resetDisplayMode: boolean = true): void {
    this.scale = 1;
    this.rotation = 0;
    if (resetDisplayMode) this.displayMode = 'fit';
    this.resetPosition();
    this.isDragging = false;
    this.scheduleDialogResize();
  }

  toggleDisplayMode(): void {
    if (!this.canInteract()) return;
    const newMode = this.displayMode === 'fit' ? 'real' : 'fit';
    this.resetTransform(false);
    this.displayMode = newMode;
    if (this.displayMode === 'real') setTimeout(() => this.centerImageInRealMode(), 50);
  }

  private centerImageInRealMode(): void {
    const container = this.imageContainer?.nativeElement;
    const image = this.mediaImage?.nativeElement;
    
    if (!container || !image) return;
    
    if (this.imageAlreadyAtRealSize) {
      container.scrollLeft = 0;
      container.scrollTop = 0;
      return;
    }
    
    const scrollLeft = (image.naturalWidth - container.clientWidth) / 2;
    const scrollTop = (image.naturalHeight - container.clientHeight) / 2;
    
    container.scrollLeft = Math.max(0, scrollLeft);
    container.scrollTop = Math.max(0, scrollTop);
  }

  private checkIfImageFitsViewport(): void {
    const image = this.mediaImage?.nativeElement;
    if (!image || this.currentMedia?.typeId !== this.mediaTypes.IMAGE) {
      this.imageAlreadyAtRealSize = false;
      return;
    }

    const availableWidth = window.innerWidth - 96;
    const availableHeight = window.innerHeight - 180;

    const imageWidth = image.naturalWidth;
    const imageHeight = image.naturalHeight;

    this.imageAlreadyAtRealSize = imageWidth <= availableWidth && imageHeight <= availableHeight;
  }

  onMouseDown(event: MouseEvent): void {
    const currentMedia = this.currentMedia;
    if (!currentMedia || !this.mediaViewerService.canDragMedia(currentMedia)) return;
    event.preventDefault();
    event.stopPropagation();
    this.isDragging = true;
    this.dragStartX = event.clientX;
    this.dragStartY = event.clientY;
    
    if (this.displayMode === 'real') {
      const container = this.imageContainer?.nativeElement;
      if (container) {
        this.initialScrollLeft = container.scrollLeft;
        this.initialScrollTop = container.scrollTop;
      }
    } else {
      this.initialTranslateX = this.translateX;
      this.initialTranslateY = this.translateY;
      this.dragLimits = this.calculateDragLimits();
    }
  }

  @HostListener('document:mousemove', ['$event'])
  onMouseMove(event: MouseEvent): void {
    if (!this.isDragging) return;
    event.preventDefault();
    event.stopPropagation();
    const deltaX = event.clientX - this.dragStartX;
    const deltaY = event.clientY - this.dragStartY;

    if (this.displayMode === 'real') {
      const container = this.imageContainer?.nativeElement;
      if (container) {
        container.scrollLeft = this.initialScrollLeft - deltaX;
        container.scrollTop = this.initialScrollTop - deltaY;
      }
    } else {
      const newTranslateX = this.initialTranslateX + deltaX;
      const newTranslateY = this.initialTranslateY + deltaY;

      this.translateX = Math.max(this.dragLimits.minX, Math.min(this.dragLimits.maxX, newTranslateX));
      this.translateY = Math.max(this.dragLimits.minY, Math.min(this.dragLimits.maxY, newTranslateY));
    }
  }

  @HostListener('document:mouseup')
  onMouseUp(): void {
    if (this.isDragging) {
      this.wasDragging = true;
      setTimeout(() => {
        this.isDragging = false;
        this.wasDragging = false;
      }, 0);
    }
  }

  get currentMedia(): Media | undefined {
    return this.medias?.[this.currentIndex];
  }

  get isCurrentMediaConverting(): boolean {
    return this.convertingMediaIndexes.has(this.currentIndex);
  }

  getTransformStyle(): string {
    if (this.displayMode === 'real') return '';
    return this.mediaViewerService.getTransformStyle(this.translateX, this.translateY, this.scale, this.rotation);
  }

  private async handleHeicConversion(media: Media, mediaIndex: number): Promise<void> {
    if (!this.mediaViewerService.needsHeicConversion(media)) return;

    this.convertingMediaIndexes.add(mediaIndex);

    try {
      await this.mediaViewerService.convertHeic(media);

      if (this.medias[this.currentIndex] === media) {
        this.updateMediaSrc();
        this.scheduleDialogResize();
      }
    } finally {
      this.convertingMediaIndexes.delete(mediaIndex);
    }
  }

  private exitFullscreen(): void {
    if (this.document.exitFullscreen) {
      this.document.exitFullscreen();
    } else if ((this.document as any).webkitExitFullscreen) {
      (this.document as any).webkitExitFullscreen();
    } else if ((this.document as any).mozCancelFullScreen) {
      (this.document as any).mozCancelFullScreen();
    } else if ((this.document as any).msExitFullscreen) {
      (this.document as any).msExitFullscreen();
    }
  }

  close(): void { this.dialogRef.close(); }

  onBackgroundClick(event: MouseEvent): void {
    if (this.isDragging || this.wasDragging) return;
    const target = event.target as HTMLElement;
    if (target.closest('[data-prevent-close="true"]')) return;
    this.close();
  }

  onMediaLoaded(): void {
    this.isMediaLoading = false;
    this.showLoadingSpinner = false;
    this.clearLoadingSpinnerTimeout();
    requestAnimationFrame(() => {
      this.scheduleDialogResize();
      setTimeout(() => {
        this.scheduleDialogResize();
        this.applyDragLimits();
        this.setupWheelListeners();
        setTimeout(() => {
          this.checkIfImageFitsViewport();
        }, 100);
      }, 0);
    });
  }

  onImageError(): void {
    this.imageLoadError = true;
    this.isMediaLoading = false;
    this.showLoadingSpinner = false;
    this.clearLoadingSpinnerTimeout();
  }

  private startLoadingSpinnerTimeout(): void {
    this.clearLoadingSpinnerTimeout();
    this.loadingSpinnerTimeout = setTimeout(() => {
      if (this.isMediaLoading) {
        this.showLoadingSpinner = true;
      }
    }, 250);
  }

  private clearLoadingSpinnerTimeout(): void {
    if (this.loadingSpinnerTimeout) {
      clearTimeout(this.loadingSpinnerTimeout);
      this.loadingSpinnerTimeout = null;
    }
  }

  private setDialogReady(): void {
    this.isReady = true;
    const dialogPanel = this.document.querySelector('.media-viewer-modal-dialog');
    const backdrop = this.document.querySelector('.cdk-overlay-backdrop.backdrop-class');
    if (dialogPanel) dialogPanel.classList.add('is-ready');
    if (backdrop) backdrop.classList.add('is-ready');
  }

  resetPosition(): void {
    this.translateX = 0;
    this.translateY = 0;
  }

  private scheduleDialogResize(): void {
    if (this.resizeRequestId) cancelAnimationFrame(this.resizeRequestId);
    this.resizeRequestId = requestAnimationFrame(() => {
      this.adjustDialogSize();
      this.resizeRequestId = null;
    });
  }

  private adjustDialogSize(): void {
    this.dialogRef?.updateSize('100vw', '100vh');
  }

  private applyDragLimits(): void {
    const limits = this.calculateDragLimits();
    this.translateX = Math.max(limits.minX, Math.min(limits.maxX, this.translateX));
    this.translateY = Math.max(limits.minY, Math.min(limits.maxY, this.translateY));
  }

  private calculateDragLimits(): { minX: number; maxX: number; minY: number; maxY: number } {
    let mediaElement: HTMLElement | null = null;
    let containerElement: HTMLElement | null = null;

    if (this.currentMedia?.typeId === this.mediaTypes.IMAGE) {
      mediaElement = this.mediaImage?.nativeElement;
      containerElement = this.imageContainer?.nativeElement;
    } else if (this.currentMedia?.typeId === this.mediaTypes.VIDEO) {
      mediaElement = this.mediaVideo?.nativeElement;
      containerElement = this.videoContainer?.nativeElement;
    }

    if (!mediaElement || !containerElement) return { minX: 0, maxX: 0, minY: 0, maxY: 0 };

    const viewerContent = containerElement.parentElement;
    if (!viewerContent) return { minX: 0, maxX: 0, minY: 0, maxY: 0 };

    const viewportWidth = viewerContent.clientWidth;
    const viewportHeight = viewerContent.clientHeight;

    const computedStyle = window.getComputedStyle(mediaElement);
    let baseWidth = parseFloat(computedStyle.width) || mediaElement.offsetWidth;
    let baseHeight = parseFloat(computedStyle.height) || mediaElement.offsetHeight;

    if (baseWidth === 0 || baseHeight === 0 || isNaN(baseWidth) || isNaN(baseHeight)) {
      if (mediaElement instanceof HTMLImageElement) {
        baseWidth = mediaElement.naturalWidth || 100;
        baseHeight = mediaElement.naturalHeight || 100;
      } else if (mediaElement instanceof HTMLVideoElement) {
        baseWidth = mediaElement.videoWidth || 100;
        baseHeight = mediaElement.videoHeight || 100;
      }
    }

    const scaledWidth = baseWidth * this.scale;
    const scaledHeight = baseHeight * this.scale;

    const angle = (this.rotation % 360 + 360) % 360;
    const radians = angle * Math.PI / 180;
    const cos = Math.abs(Math.cos(radians));
    const sin = Math.abs(Math.sin(radians));

    const rotatedWidth = scaledWidth * cos + scaledHeight * sin;
    const rotatedHeight = scaledWidth * sin + scaledHeight * cos;

    if (rotatedWidth <= viewportWidth && rotatedHeight <= viewportHeight) {
      return { minX: 0, maxX: 0, minY: 0, maxY: 0 };
    }

    const maxX = (viewportWidth + rotatedWidth) / 2 - this.MIN_VISIBLE_MARGIN;
    const minX = -maxX;

    const maxY = (viewportHeight + rotatedHeight) / 2 - this.MIN_VISIBLE_MARGIN;
    const minY = -maxY;

    return { minX, maxX, minY, maxY };
  }

}