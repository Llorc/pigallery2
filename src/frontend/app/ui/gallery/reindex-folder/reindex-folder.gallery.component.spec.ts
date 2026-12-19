import {TestBed} from '@angular/core/testing';
import {signal} from '@angular/core';
import {Subject} from 'rxjs';
import {ReindexFolderGalleryComponent} from './reindex-folder.gallery.component';
import {ContentLoaderService} from '../contentLoader.service';
import {ScheduledJobsService} from '../../settings/scheduled-jobs.service';
import {NotificationService} from '../../../model/notification.service';
import {ContentWrapperWithError} from '../../../../../common/entities/ContentWrapper';
import {JobDTOUtils} from '../../../../../common/entities/job/JobDTO';

describe('ReindexFolderGalleryComponent', () => {
  let component: ReindexFolderGalleryComponent;
  let content: ReturnType<typeof signal<ContentWrapperWithError>>;
  let reloadCurrentContent: ReturnType<typeof vi.fn>;
  let jobsService: {
    start: ReturnType<typeof vi.fn>; subscribeToProgress: ReturnType<typeof vi.fn>;
    unsubscribeFromProgress: ReturnType<typeof vi.fn>; onJobFinish: Subject<string>
  };
  let notification: { warning: ReturnType<typeof vi.fn> };

  // the folder name has accents on purpose: the job must get it unchanged
  const folder = (path: string, name: string): ContentWrapperWithError =>
    ({directory: {path, name}} as unknown as ContentWrapperWithError);
  const config = {indexChangesOnly: false, folder: 'Vacation/Árvíztűrő tükörfúrógép'};
  const hash = JobDTOUtils.getHashName('Indexing', config);

  beforeEach(() => {
    content = signal<ContentWrapperWithError>({} as ContentWrapperWithError);
    reloadCurrentContent = vi.fn().mockResolvedValue(undefined);
    jobsService = {
      start: vi.fn().mockResolvedValue(undefined), subscribeToProgress: vi.fn(),
      unsubscribeFromProgress: vi.fn(), onJobFinish: new Subject<string>()
    };
    notification = {warning: vi.fn()};
    TestBed.configureTestingModule({
      providers: [
        {provide: ContentLoaderService, useValue: {content, reloadCurrentContent}},
        {provide: ScheduledJobsService, useValue: jobsService},
        {provide: NotificationService, useValue: notification}
      ]
    });
    // only the component logic is tested here
    TestBed.overrideComponent(ReindexFolderGalleryComponent, {set: {template: '', imports: []}});
    component = TestBed.createComponent(ReindexFolderGalleryComponent).componentInstance;
  });

  it('should index the shown folder alone, then reload it', async () => {
    content.set(folder('Vacation/', 'Árvíztűrő tükörfúrógép'));
    await component.reindexFolder();
    expect(jobsService.subscribeToProgress).toHaveBeenCalled();
    expect(jobsService.start).toHaveBeenCalledWith('Indexing', config, true);
    expect(component.reindexing()).toBe(true);

    jobsService.onJobFinish.next('Photo Converting-x'); // another job
    expect(reloadCurrentContent).not.toHaveBeenCalled();

    jobsService.onJobFinish.next(hash);
    expect(reloadCurrentContent).toHaveBeenCalled();
    expect(component.reindexing()).toBe(false);
    expect(jobsService.unsubscribeFromProgress).toHaveBeenCalled();
  });

  it('should not start twice while reindexing', async () => {
    content.set(folder('Vacation/', 'Lake'));
    await component.reindexFolder();
    await component.reindexFolder();
    expect(jobsService.start).toHaveBeenCalledTimes(1);
  });

  it('should do nothing without a folder (e.g. on a search result)', async () => {
    await component.reindexFolder();
    expect(jobsService.start).not.toHaveBeenCalled();
    expect(component.reindexing()).toBe(false);
  });

  // e.g. another job is running
  it('should warn when the job does not start', async () => {
    jobsService.start.mockRejectedValue({message: 'Job error: Error: Can\'t start this job while another is running'});
    content.set(folder('Vacation/', 'Lake'));
    await component.reindexFolder();
    expect(notification.warning).toHaveBeenCalled();
    expect(component.reindexing()).toBe(false);
    expect(jobsService.unsubscribeFromProgress).toHaveBeenCalled();
  });

  it('should stop following the job when it is destroyed', async () => {
    content.set(folder('Vacation/', 'Lake'));
    await component.reindexFolder();
    TestBed.resetTestingModule();
    expect(jobsService.unsubscribeFromProgress).toHaveBeenCalled();
  });
});
