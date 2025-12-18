import { ChangeDetectionStrategy, Component, EventEmitter, Output, input, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { Media } from '../../../types/multimedia-viewer.type';
import { MediaViewerService } from '../media-viewer.service';

@Component({
  selector: 'app-media-viewer-controls',
  standalone: true,
  imports: [CommonModule, MatButtonModule, MatIconModule],
  templateUrl: './media-viewer-controls.component.html',
  styleUrls: ['./media-viewer-controls.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class MediaViewerControlsComponent {
  currentIndex = input<number>(0);
  isModalMode = input<boolean>(true);
  scale = input<number>(1);
  media = input<Media | undefined>(undefined);
  medias = input<Media[]>([]);
  displayMode = input<'fit' | 'real'>('fit');
  isRealSizeDisabled = input<boolean>(false);

  private readonly mediaViewerService = inject(MediaViewerService);

  get totalItems(): number {
    return this.mediaViewerService.getTotalItems(this.medias());
  }

  get hasMultipleMedias(): boolean {
    return this.mediaViewerService.hasMultipleMedias(this.medias());
  }

  get showZoomControls(): boolean {
    return this.mediaViewerService.shouldShowZoomControls(this.media());
  }

  get showHelpText(): boolean {
    return this.mediaViewerService.shouldShowHelpText(this.media());
  }

  get displayModeIcon(): string {
    return this.displayMode() === 'fit' ? 'photo_size_select_actual' : 'fit_screen';
  }

  get displayModeTitle(): string {
    return this.displayMode() === 'fit' ? 'Tamaño real (F)' : 'Ajustar a pantalla (F)';
  }

  @Output() zoomIn = new EventEmitter<void>();
  @Output() zoomOut = new EventEmitter<void>();
  @Output() resetTransform = new EventEmitter<void>();
  @Output() rotateLeft = new EventEmitter<void>();
  @Output() rotateRight = new EventEmitter<void>();
  @Output() prev = new EventEmitter<void>();
  @Output() next = new EventEmitter<void>();
  @Output() toggleDisplayMode = new EventEmitter<void>();
}
