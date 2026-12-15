/** Port of data/seed.js (the frontend's sample data). SAMPLE DATA ONLY: every name, number and amount is invented. */
import { COMPANY } from './company-data.js';

const E = (l: string) => `Sample Employer ${l} (fictitious)`;

// name, nation, age, gender, job, city, home address, amount, paid months, kafala, iqama expiry
type SampleRow = [string, 'BD' | 'PK' | 'IN', number, 'Male' | 'Female', string, string, string, number, number, 'Active' | 'Pending' | 'Expired' | 'Completed', string];

export const SAMPLE_ROWS: SampleRow[] = [
  ['Rafiqul Sample', 'BD', 29, 'Male', 'Machine operator', 'Riyadh', 'Sample address, Cumilla', 30000, 2, 'Completed', '2027-08-14'],
  ['Shahin Testuddin', 'BD', 34, 'Male', 'Welder', 'Dammam', 'Sample address, Sylhet', 24000, 4, 'Completed', '2027-03-02'],
  ['Mizan Demo Hossain', 'BD', 41, 'Male', 'Forklift driver', 'Riyadh', 'Sample address, Dhaka', 45000, 1, 'Active', '2027-01-20'],
  ['Sumaiya Sample', 'BD', 27, 'Female', 'Quality inspector', 'Riyadh', 'Sample address, Chattogram', 18000, 0, 'Pending', '2027-05-11'],
  ['Jahid Example', 'BD', 31, 'Male', 'Packaging worker', 'Jubail', 'Sample address, Noakhali', 27500, 3, 'Active', '2026-11-18'],
  ['Arif Testman', 'BD', 38, 'Male', 'Electrician', 'Riyadh', 'Sample address, Bogura', 36000, 6, 'Completed', '2027-09-30'],
  ['Nasima Demo', 'BD', 33, 'Female', 'Store keeper', 'Jeddah', 'Sample address, Khulna', 21000, 0, 'Expired', '2026-10-05'],
  ['Kamrul Placeholder', 'BD', 26, 'Male', 'General helper', 'Riyadh', 'Sample address, Tangail', 12000, 2, 'Completed', '2027-06-22'],
  ['Imran Sample Khan', 'PK', 36, 'Male', 'Maintenance technician', 'Riyadh', 'Sample address, Lahore', 48000, 2, 'Active', '2027-04-17'],
  ['Bilal Demo Ahmed', 'PK', 28, 'Male', 'CNC operator', 'Dammam', 'Sample address, Faisalabad', 33000, 0, 'Pending', '2027-02-08'],
  ['Usman Testwala', 'PK', 44, 'Male', 'Production supervisor', 'Riyadh', 'Sample address, Rawalpindi', 60000, 5, 'Completed', '2027-11-01'],
  ['Ayesha Example', 'PK', 30, 'Female', 'Accounts assistant', 'Riyadh', 'Sample address, Karachi', 30000, 1, 'Active', '2027-07-09'],
  ['Hamza Placeholder', 'PK', 25, 'Male', 'General helper', 'Yanbu', 'Sample address, Multan', 15000, 0, 'Pending', '2027-01-30'],
  ['Tariq Demo', 'PK', 39, 'Male', 'Heavy truck driver', 'Jeddah', 'Sample address, Peshawar', 39000, 2, 'Expired', '2026-09-27'],
  ['Ramesh Sample Kumar', 'IN', 35, 'Male', 'Mechanical fitter', 'Riyadh', 'Sample address, Lucknow', 42000, 3, 'Completed', '2027-10-12'],
  ['Suresh Testan', 'IN', 42, 'Male', 'Boiler operator', 'Jubail', 'Sample address, Chennai', 25000, 0, 'Pending', '2027-03-25'],
  ['Priya Demo Nair', 'IN', 29, 'Female', 'Lab technician', 'Riyadh', 'Sample address, Kochi', 36000, 6, 'Completed', '2027-08-03'],
  ['Arjun Example Singh', 'IN', 32, 'Male', 'Crane operator', 'Dammam', 'Sample address, Amritsar', 54000, 1, 'Active', '2027-02-19'],
  ['Farhan Placeholder', 'IN', 27, 'Male', 'Painter', 'Riyadh', 'Sample address, Hyderabad', 18000, 3, 'Completed', '2027-05-28'],
  ['Vijay Testkar', 'IN', 47, 'Male', 'Safety officer', 'Riyadh', 'Sample address, Pune', 31000, 0, 'Pending', '2026-12-29'],
];

const home = { BD: 'Sample Home Employer (Dhaka)', PK: 'Sample Home Employer (Lahore)', IN: 'Sample Home Employer (Mumbai)' };
const pad = (n: number) => String(n).padStart(2, '0');

export interface SampleWorker {
  code: string;
  name: string;
  nationality: 'BD' | 'PK' | 'IN';
  age: number;
  gender: 'Male' | 'Female';
  jobTitle: string;
  location: string;
  homeAddress: string;
  amount: number;
  kafalaStatus: SampleRow[9];
  iqamaExpiry: string;
  passport: string;
  iqama: string;
  mobile: string;
  employer: string;
  previousEmployer: string;
  homeEmployer: string | null;
  employmentStatus: 'Active' | 'Pending' | 'Expired';
  transferDate: string | null;
  contractStart: string;
  contractExpiry: string;
}
export interface SamplePayment { workerCode: string; date: string; amount: number; method: 'Bank transfer'; reference: string; note: string }
export interface SampleExpense { workerCode: string; category: 'Government fee' | 'Iqama renewal' | 'Work permit' | 'Medical insurance'; amount: number; status: 'Paid' | 'Planned'; date: string; note: string }

export function buildSample(): { workers: SampleWorker[]; payments: SamplePayment[]; expenses: SampleExpense[] } {
  const payments: SamplePayment[] = [];
  const workers = SAMPLE_ROWS.map((r, i): SampleWorker => {
    const [name, nationality, age, gender, jobTitle, location, homeAddress, amount, months, kafalaStatus, iqamaExpiry] = r;
    const id = `W${pad(i + 1)}`;
    for (let k = 0; k < months; k++) {
      // Latest payment falls on 5 December 2026, earlier ones step back a month each.
      payments.push({ workerCode: id, date: `2026-${pad(12 - months + 1 + k)}-05`,
        amount: Math.min(6000, amount - k * 6000), method: 'Bank transfer', reference: `SAMPLE-${id}-${k + 1}`, note: 'Sample entry' });
    }
    const pending = kafalaStatus === 'Pending';
    return {
      code: id, name, nationality, age, gender, jobTitle, location, homeAddress, amount, kafalaStatus, iqamaExpiry,
      passport: `X${nationality}${pad(i + 1)}00000`.slice(0, 9),
      iqama: `20000000${pad(i + 1)}`,
      mobile: `+9665000000${pad(i + 1)}`,
      employer: pending ? E('C') : COMPANY.name,
      previousEmployer: pending ? E('A') : E(i % 2 ? 'B' : 'A'),
      homeEmployer: i % 4 === 3 ? null : home[nationality],
      employmentStatus: pending ? 'Pending' : kafalaStatus === 'Expired' ? 'Expired' : 'Active',
      transferDate: kafalaStatus === 'Completed' ? `2026-0${(i % 5) + 2}-15` : null,
      contractStart: kafalaStatus === 'Expired' ? '2024-10-01' : '2026-02-01',
      contractExpiry: kafalaStatus === 'Expired' ? '2026-10-01' : '2028-01-31',
    };
  });
  const expenses = ([
    ['W01', 'Government fee', 1000, 'Paid'], ['W02', 'Medical insurance', 800, 'Paid'],
    ['W04', 'Work permit', 1200, 'Planned'], ['W10', 'Government fee', 1000, 'Planned'], ['W11', 'Iqama renewal', 700, 'Paid'],
  ] as const).map(([workerCode, category, amount, status]): SampleExpense => ({ workerCode, category, amount, status,
    date: '2026-11-10', note: 'Sample figure. Replace with the actual invoice.' }));
  return { workers, payments, expenses };
}
