// Temporary, isolated visual QA entry. All records below are explicitly synthetic.
import { createRoot } from 'react-dom/client';
import { ThemeProvider } from './services/theme';
import DashboardPage from './pages/dashboard/DashboardPage';
import CreateImagePage from './pages/create/CreateImagePage';
import LibraryPage from './pages/library/LibraryPage';
import HistoryPage from './pages/history/HistoryPage';
import AccountSettingsPage from './pages/settings/AccountSettingsPage';
import ImageDetailPage from './pages/detail/ImageDetailPage';
import artwork from './assets/auth/login-aurora.png';
import './index.css';

const id = '000000000000000000000001';
const image = { id, generationId:id, title:'Ảnh minh họa QA — không phải ảnh tài khoản', prompt:'Mô tả mẫu để kiểm tra màu và chữ.', createdAt:'2026-11-07T00:00:00Z', width:1024, height:1536, format:'png', bytes:100000, contentUrl:artwork, downloadUrl:artwork, model:'FLUX.1 Schnell', isFavorite:false };
const job = { id, prompt:'Dữ liệu QA: thế giới dưới đại dương', status:'succeeded', model:'FLUX.1 Schnell', createdAt:'2026-11-07T00:00:00Z', startedAt:'2026-11-07T00:00:00Z', completedAt:'2026-11-07T00:00:03Z', durationMs:3000, imageId:id, error:null };
const thread = { id, title:'Cuộc QA — dữ liệu mẫu', createdAt:new Date().toISOString(), lastActivityAt:new Date().toISOString(), activeGenerationId:'000000000000000000000014', seedImageId:id, forkedFrom:{threadId:'000000000000000000000003',title:'Cuộc QA thứ hai'}, coverImageUrl:artwork };
const threadJobs = [
  { ...job, id:'000000000000000000000014', prompt:'Dữ liệu QA: đang tạo', status:'processing', imageId:null, durationMs:null, threadId:id, continuedFromImageId:id },
  { ...job, id:'000000000000000000000013', prompt:'Dữ liệu QA: lỗi', status:'failed', imageId:null, threadId:id, continuedFromImageId:null, error:{code:'QA',message:'Lỗi mẫu để kiểm tra hiển thị.'} },
  { ...job, id:'000000000000000000000012', prompt:'Dữ liệu QA: ảnh đã xóa', imageDeleted:true, threadId:id, continuedFromImageId:id },
  { ...job, id:'000000000000000000000011', threadId:id, continuedFromImageId:null, aspectRatio:'16:9', style:'cinematic' },
];
const olderJobs = [21,22,23,24].map((n) => ({ ...job, id:'0000000000000000000000'+n, prompt:'Dữ liệu QA: lần tạo cũ '+n, status:'failed', imageId:null, threadId:id, continuedFromImageId:null, error:{code:'QA',message:'Lỗi mẫu cũ hơn.'} }));
window.fetch = async (input, init) => {
  const path = String(input).split('?')[0];
  let data: unknown;
  if(path.endsWith('/auth/csrf')) data={csrfToken:'qa-csrf'};
  else if(init?.method==='POST' && path.endsWith('/generations')) data={...threadJobs[0], id:'000000000000000000000031', prompt:'Dữ liệu QA: yêu cầu vừa gửi', status:'queued'};
  else if(path.endsWith('/auth/me')) data={user:{id,displayName:'Tài khoản QA',email:'qa@example.invalid',createdAt:'2026-11-07T00:00:00Z'}};
  else if(path.endsWith('/usage/me')) data={grantedToday:5,acceptedToday:1,remainingToday:4,resetAt:'2026-11-08T00:00:00Z',configured:false};
  else if(path.endsWith('/stats/me')) data={totals:{savedImages:1,bytes:100000},averageDurationMs:3000,jobsByDay:[],jobsByStatus:[]};
  else if(path.endsWith('/threads')) data={items:[thread,{...thread,id:'000000000000000000000003',title:'Cuộc QA thứ hai, tên dài để kiểm tra cắt chữ trong danh sách',activeGenerationId:null,lastActivityAt:'2026-11-01T00:00:00Z'}],nextCursor:null};
  else if(path.endsWith('/threads/'+id)) data=thread;
  else if(path.endsWith('/threads/'+id+'/generations')) data=String(input).includes('cursor=') ? {items:olderJobs,nextCursor:null} : {items:threadJobs,nextCursor:'qa-older'};
  else if(path.endsWith('/generations/000000000000000000000014')) data=threadJobs[0];
  else if(path.endsWith('/images')) data={items:[image],nextCursor:null};
  else if(path.endsWith('/images/'+id)) data=image;
  else if(path.endsWith('/generations')) data={items:[job,{...job,id:'000000000000000000000002',status:'failed',imageId:null,error:{code:'QA',message:'Lỗi mẫu để kiểm tra hiển thị.'}}],nextCursor:null};
  else throw new Error('QA: thao tác này không được mô phỏng.');
  return new Response(JSON.stringify({success:true,data}),{headers:{'Content-Type':'application/json'}});
};
const page = new URLSearchParams(location.search).get('page');
const routes = {create:<CreateImagePage threadId={null} />,thread:<CreateImagePage threadId={id} />,library:<LibraryPage />,history:<HistoryPage />,settings:<AccountSettingsPage />,detail:<ImageDetailPage imageId={id} />,dashboard:<DashboardPage />};
createRoot(document.getElementById('root')!).render(<ThemeProvider><div style={{position:'fixed',bottom:0,left:0,zIndex:999,fontSize:11,padding:6,background:'var(--surface-elevated)',color:'var(--text-primary)',border:'1px solid var(--border-primary)'}}>QA — DỮ LIỆU MẪU, KHÔNG PHẢI TÀI KHOẢN THẬT</div>{routes[page as keyof typeof routes]??routes.dashboard}</ThemeProvider>);
