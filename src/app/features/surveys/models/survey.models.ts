export type SurveyQuestionType = 'document' | 'health_documents' | 'yes_no' | 'notes';
export type SurveyStatus = 'active' | 'paused' | 'archived';
export type SurveyResponseStatus = 'draft' | 'submitted';
export type SurveyDateCalendar = 'gregorian' | 'hijri';
export type SurveyDocumentStatus = 'available' | 'missing';

export type SurveySchedule = {
  type: 'daily' | 'weekly' | 'month_start' | 'month_end';
  startDate: string;
  startTime?: string;
  endOfDay?: boolean;
  endDate?: string;
  weekDay?: number;
  timezone: string;
  missedPolicy: 'latest_only';
};

export interface SurveyQuestion {
  id: string;
  type: SurveyQuestionType;
  label: string;
  required: boolean;
  reasonRequiredWhen?: 'no';
}

export interface Survey {
  id: string;
  title: string;
  description?: string;
  status: SurveyStatus;
  kind?: 'documents' | 'inventory';
  inventory?: { typeId: string };
  /** Legacy monthly start. New surveys should define schedule instead. */
  startsFrom?: string;
  schedule?: SurveySchedule;
  scheduleHistory?: SurveySchedule[];
  targetBranchIds: string[];
  excludedBranchIds: string[];
  version: number;
  questions: SurveyQuestion[];
}

export interface DocumentAnswer {
  /** Missing on legacy answers; those documents are treated as available. */
  status?: SurveyDocumentStatus;
  documentNumber: string;
  expiryDate: string;
  /** Missing on older answers; those dates were Gregorian. */
  expiryDateCalendar?: SurveyDateCalendar;
}

export interface HealthDocumentWorker {
  id: string;
  fullName: string;
  employeeNumber: string;
  hasBranchFingerprint: 'yes' | 'no';
  identityNumber: string;
  phoneNumber: string;
  /** Missing on legacy answers; those certificates are treated as available. */
  healthCertificateStatus?: SurveyDocumentStatus;
  healthCertificateExpiryDate: string;
  healthCertificateExpiryDateCalendar?: SurveyDateCalendar;
  /** Missing on legacy answers; those certificates are treated as available. */
  educationCertificateStatus?: SurveyDocumentStatus;
  educationExpiryDate: string;
  educationExpiryDateCalendar?: SurveyDateCalendar;
}

export interface HealthDocumentsAnswer {
  workers: HealthDocumentWorker[];
}

export interface YesNoAnswer {
  value: 'yes' | 'no' | '';
  reason?: string;
}

export interface NotesAnswer {
  value: string;
}

export type SurveyAnswer = DocumentAnswer | HealthDocumentsAnswer | YesNoAnswer | NotesAnswer;
export type SurveyAnswers = Record<string, SurveyAnswer>;

export interface SurveyResponse {
  surveyId: string;
  branchId: string;
  occurrenceDate?: string;
  /** Legacy response period. */
  month?: string;
  status: SurveyResponseStatus;
  answers: SurveyAnswers;
  inventoryAnswers?: Record<string, InventorySurveyAnswer>;
  inventoryCountsLocked?: boolean;
  surveySnapshot?: Pick<Survey, 'title' | 'version' | 'questions' | 'schedule' | 'startsFrom'>;
  prefilledFromDate?: string;
  prefilledFromMonth?: string;
}

export interface InventorySurveyAnswer {
  productName: string;
  expectedQuantity: number;
  actualQuantity: number | null;
  difference: number | null;
  reason: string;
  referenceDate: string;
  appliedSurplus?: number;
  weeklyDailyExcess?: number;
  previousWeekDifference?: number | null;
  weeklyDamaged?: number;
  weeklyFreeIncrease?: number;
}

/** Only the latest scheduled occurrence is required. */
export interface RequiredSurvey {
  survey: Survey;
  occurrenceDate: string;
}
