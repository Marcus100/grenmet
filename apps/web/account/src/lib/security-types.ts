/** State of the change-email form. `codeSent` is set after a code was emailed to the current address. */
export interface EmailChangeState {
  codeSent: boolean;
  error: string | null;
}

export const initialEmailChangeState: EmailChangeState = {
  error: null,
  codeSent: false,
};
