# 404 Marks LMS

404 Marks is a comprehensive, modern Learning Management System (LMS) tailored for structured assignment submission, classroom management, and real-time grading. Built with a robust full-stack architecture, it features a minimalist, developer-focused UI and advanced integrations.

## Features

*   **Role-Based Dashboards**: Distinct interfaces and functionalities for Faculty and Students.
*   **Classroom Management**: Effortlessly create classes, manage rosters with CSV bulk uploads, and organize curriculums.
*   **Assignment & Submission Portal**: Streamlined assignment distribution and submission tracking, differentiating between submitted and pending students.
*   **Secure Authentication**: Features email-based OTP verification during registration and robust OAuth connectivity.
*   **Cloud Storage Integrations**: Flexible storage provider toggle system for faculty to manage student submissions securely across Microsoft, Google Cloud environments, and AWS S3. Includes GitHub integrations for code-based assignments.
*   **Real-time Tracking & Gamification**: Real-time submission tracking, combined with achievement badges to enhance student engagement.
*   **Advanced Evaluation Tools**: Faculty-controlled manual submission overrides and a streamlined "Quick Review" evaluation mode for efficient grading.

## Tech Stack

**Frontend:**
*   Next.js (React)
*   Tailwind CSS (for styling)
*   Framer Motion & Vanilla Tilt (for dynamic, modern micro-animations)
*   Lucide React (Icons)
*   Canvas Confetti (Gamification/Celebration effects)

**Backend:**
*   Node.js with Express.js
*   MongoDB (with Mongoose)
*   JSON Web Tokens (JWT) & Bcrypt (Authentication)
*   Nodemailer (Email OTP verification)
*   Multer & CSV Parser (File and roster uploads)
*   Google APIs (Cloud Storage integration)

## Project Structure

The repository is structured into two main directories:

*   `/frontend`: Contains the Next.js frontend application.
*   `/backend`: Contains the Node.js/Express backend server.

## Getting Started

### Prerequisites

*   Node.js (v18 or higher)
*   MongoDB instance (local or Atlas)
*   Cloud Provider Credentials (Google Cloud/AWS/Microsoft for storage integrations)
*   SMTP Server Credentials (for Nodemailer/OTP)

### Backend Setup

1.  Navigate to the backend directory:
    ```bash
    cd backend
    ```
2.  Install dependencies:
    ```bash
    npm install
    ```
3.  Create a `.env` file in the `backend` directory with the following variables:
    ```env
    PORT=5000
    MONGODB_URI=your_mongodb_connection_string
    JWT_SECRET=your_jwt_secret
    SMTP_EMAIL=your_smtp_email
    SMTP_PASSWORD=your_smtp_password
    # Add Google Cloud, AWS, or Microsoft credentials as required by the environment
    ```
4.  Start the development server:
    ```bash
    npm start
    # or npm run dev if nodemon is configured
    ```

### Frontend Setup

1.  Navigate to the frontend directory:
    ```bash
    cd frontend
    ```
2.  Install dependencies:
    ```bash
    npm install
    ```
3.  Create a `.env.local` file in the `frontend` directory:
    ```env
    NEXT_PUBLIC_API_URL=http://localhost:5000/api
    ```
4.  Start the Next.js development server:
    ```bash
    npm run dev
    ```

## Usage

Once both servers are running, access the application via your browser at `http://localhost:3000`. 
*   **Students** can register (verifying via OTP), join classrooms using a code, and submit assignments (files or GitHub links).
*   **Faculty** can create classrooms, upload student rosters via CSV, create assignments, toggle storage providers, and evaluate submissions using the Quick Review mode.

## License

This project is licensed under the ISC License.
