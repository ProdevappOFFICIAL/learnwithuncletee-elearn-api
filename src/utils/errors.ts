export class AppError extends Error {
  public readonly statusCode: number;
  public readonly isOperational: boolean;

  constructor(message: string, statusCode: number) {
    super(message);
    this.statusCode = statusCode;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

/** Plain `throw { status, message }` used across services. */
export type ServiceError = { status: number; message: string };

export const fail = (status: number, message: string): never => {
  throw { status, message } as ServiceError;
};
