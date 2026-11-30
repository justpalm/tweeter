export interface View{ 
    displayErrorMessage: (message: string) => void;
}  

export interface MessageView extends View {
    displayInfoMessage : (message: string, duration: number) => string;
    deleteMessage : (messageId: string) => void;
}

export abstract class Presenter<V extends View>{
    private _view : V;
 
    protected constructor(view : V) {
        this._view = view;
    }

    public get view() {
        return this._view;
    }

    protected async doFailureReportingOperation(operation : () => Promise<void>, opertaionDescription : string, finally_operation?: () => Promise<void>) {
      try {
        await operation();
      } catch (error) {
        const message = error instanceof Error ? error.message : "";
        const invalidCredentials = message.includes(
          "unauthorized: Invalid alias or password",
        );
        const duplicateAlias = message.includes("bad-request: Alias already registered");
        const badRequestPrefix = "bad-request:";
        const badRequestIndex = message.indexOf(badRequestPrefix);
        const badRequestDetail = badRequestIndex >= 0
          ? message.slice(badRequestIndex + badRequestPrefix.length).trim()
          : "";

        this._view.displayErrorMessage(
          message.includes("unauthorized: Invalid or expired session")
            ? "Invalid or expired session"
            : invalidCredentials
              ? "Invalid alias or password."
              : duplicateAlias
                ? "That alias is already registered. Choose another alias or sign in."
                : badRequestDetail || `Failed to ${opertaionDescription}`,
        ); 
      } finally {
        if (!!finally_operation) {
          finally_operation();
        }
      }
    }
 }; 
    
    
    

    




