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
        const message = (error as Error).message;
        this._view.displayErrorMessage(
          message.includes("unauthorized: Invalid or expired session")
            ? "Invalid or expired session"
            : `Failed to ${opertaionDescription}`,
        ); 
      } finally {
        if (!!finally_operation) {
          finally_operation();
        }
      }
    }
 }; 
    
    
    

    




