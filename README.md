# AI Job Task Project

This project is a Node.js application designed to handle AI-related tasks using a job queuing system. It leverages Redis for managing the job queue and integrates with Google's Gemini AI model to process user prompts asynchronously. The application is built with Fastify as the web framework and uses BullMQ for robust job queuing.

## Project Structure

The project is organized into the following main directories and files:

- `server.js`: The main entry point for the application, responsible for starting the Fastify server on port 3000 and registering routes.
- `src/`: Contains the core application logic.
  - `app.js`: Configures and sets up the Fastify application with CORS enabled for cross-origin requests.
  - `controllers/`:
    - `ai-task.controller.js`: Implements the business logic for AI tasks, including creating new tasks and retrieving task status. It includes queue length checks to prevent overload.
  - `db/`:
    - `redis.js`: Handles the connection to Redis using Upstash (a cloud Redis service) for job queue persistence.
  - `Job/`: Manages the job processing pipeline using BullMQ.
    - `producer.js`: Currently empty, intended for producing jobs (though job creation is handled in the controller).
    - `queue.js`: Defines the BullMQ queue instance for AI tasks.
    - `worker.js`: Processes AI tasks by consuming them from the queue, calling Google's Gemini AI API to generate responses based on user prompts.
  - `routes/`:
    - `ai-task.route.js`: Defines the API endpoints for AI tasks with input validation schemas.

## Technologies Used

- **Node.js**: Runtime environment
- **Fastify**: High-performance web framework
- **BullMQ**: Advanced job queue library for Node.js
- **Redis (via Upstash)**: In-memory data structure store for queue persistence
- **Google Gemini AI**: AI model for generating content based on prompts
- **pnpm**: Package manager
- **nodemon**: Development tool for auto-restarting the server

## API Endpoints

- `GET /`: Health check endpoint returning "working nice"
- `POST /api/ai-task`: Creates a new AI task
  - Request Body: `{ "prompt": "string" }` (min length 2)
  - Response: Job ID, status, and submission timestamp
  - Includes queue overload protection (max 100 waiting/delayed jobs)
- `GET /api/ai-task/:id`: Retrieves the status and result of a specific AI task
  - Response: Job status, result (if completed), failure reason (if failed), and progress

## Job Processing Features

- **Queue Management**: Uses BullMQ with Redis for reliable job queuing
- **Retry Mechanism**: Jobs retry up to 2 times with exponential backoff (2-second delay)
- **Cleanup**: Completed jobs are kept for 10 jobs, failed jobs are retained
- **AI Integration**: Worker processes jobs by calling Google Gemini 3 Flash Preview model
- **Error Handling**: Comprehensive error handling in controllers and worker

## Environment Setup

- Requires `GEMINI_API_KEY` environment variable for Google AI API access
- Uses Upstash Redis connection string (hardcoded in redis.js for simplicity)
- CORS enabled for all origins

## Current Progress

The project has implemented a complete AI task processing pipeline:

1. **API Layer**: RESTful endpoints for task submission and status checking with input validation
2. **Queue System**: Asynchronous job processing to handle AI requests without blocking
3. **AI Integration**: Direct integration with Google's latest Gemini AI model for content generation
4. **Persistence**: Redis-backed queue for reliability and scalability
5. **Error Handling**: Robust error handling and user feedback
6. **Load Management**: Queue length monitoring to prevent server overload

The application is ready for deployment and can handle concurrent AI task requests efficiently. Future enhancements could include user authentication, task prioritization, or integration with other AI models.
