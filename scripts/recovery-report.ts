// Validate a future scheduler response without calling the stock-changing endpoint.
// Only report fixed labels. Do not accept a 200 status alone as evidence of success.
export function recoveryStatus(status:number,body:unknown){
  if(status!==200)return 'failed';
  const report=(body as {report?:Record<string,unknown>}|null)?.report;
  if(!report||typeof report.truncated!=='boolean')return 'invalid';
  for(const key of ['scanned','released','alreadyHandled','notDue','errors','deferred']){
    const n=report[key];
    if(typeof n!=='number'||!Number.isSafeInteger(n)||n<0)return 'invalid';
  }
  if(Number(report.released)>Number(report.scanned))return 'invalid';
  if(report.errors||report.truncated)return 'incomplete';
  return report.deferred?'review':'complete';
}
