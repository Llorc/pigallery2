import {Component, DestroyRef, inject, signal} from '@angular/core';
import {Subscription} from 'rxjs';
import {NgIconComponent} from '@ng-icons/core';
import {ContentLoaderService} from '../contentLoader.service';
import {ScheduledJobsService} from '../../settings/scheduled-jobs.service';
import {NotificationService} from '../../../model/notification.service';
import {DefaultsJobs, JobDTOUtils} from '../../../../../common/entities/job/JobDTO';
import {Utils} from '../../../../../common/Utils';

/**
 * 'Reindex this folder' item of the Tools menu (admins, on a folder).
 * Reindexes the shown folder and its subfolders, e.g. after a photo was changed in place
 * (a change that does not touch the date of the folder), then reloads it.
 */
@Component({
  selector: 'app-gallery-reindex-folder',
  templateUrl: './reindex-folder.gallery.component.html',
  styleUrl: './reindex-folder.gallery.component.css',
  imports: [NgIconComponent]
})
export class ReindexFolderGalleryComponent {
  private contentLoaderService = inject(ContentLoaderService);
  private jobsService = inject(ScheduledJobsService);
  private notification = inject(NotificationService);
  /** True from the click until the job finishes. */
  public readonly reindexing = signal(false);
  private subscription: Subscription | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.end());
  }

  /**
   * Runs the Indexing job on the shown folder only, without the jobs that follow a full indexing,
   * then reloads the folder.
   */
  async reindexFolder(): Promise<void> {
    const dir = this.contentLoaderService.content()?.directory;
    if (!dir || this.reindexing()) {
      return;
    }
    const jobName = DefaultsJobs[DefaultsJobs.Indexing];
    const config = {indexChangesOnly: false, folder: Utils.concatUrls('./', dir.path, dir.name)};
    const hashName = JobDTOUtils.getHashName(jobName, config);
    this.reindexing.set(true);
    this.jobsService.subscribeToProgress();
    this.subscription = this.jobsService.onJobFinish.subscribe((finished: string) => {
      if (finished !== hashName) {
        return;
      }
      this.end();
      this.contentLoaderService.reloadCurrentContent().catch(console.error);
    });
    try {
      await this.jobsService.start(jobName, config, true);
    } catch (e) {
      this.end();
      this.notification.warning((e as { message?: string })?.message ?? null, $localize`Reindexing failed`);
    }
  }

  private end(): void {
    if (!this.subscription) {
      return;
    }
    this.subscription.unsubscribe();
    this.subscription = null;
    this.jobsService.unsubscribeFromProgress();
    this.reindexing.set(false);
  }
}
