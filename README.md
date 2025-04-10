# IZGC Webservice

A web service that interfaces with imp_tools to provide web functionality for the Imp Zone Game Club (IZGC) application. This service handles Firestore bundle generation and hosting for offline data access.

## Architecture

The system uses a multi-tier architecture:

1. **Python Service (Cloud Run)**:
   - Manages the Firestore DB connection
   - Generates bundle data
   - Provides API endpoints for bundle generation

2. **Firebase Functions (Middleware)**:
   - Authenticates and authorizes users
   - Triggers the Cloud Run service to generate bundles
   - Stores bundle files in Firebase Storage

3. **Firebase Hosting**:
   - Serves the web interface
   - Hosts the generated bundle files as static assets with caching
   - Provides a UI for users to browse and download bundles

## Features

- Serves as a frontend interface to imp_tools functions
- Generates and hosts Firestore bundles as static assets
- Updates bundles daily via scheduled Cloud Function
- Serves bundles through Firebase Storage for caching
- Direct access to bundle files through bundle directory browsing

## Project Structure

```
izgc-webservice/
├── functions/
│   ├── index.js           # Cloud Functions in JavaScript
│   └── package.json       # Function dependencies
├── public/
│   ├── index.html         # Web interface
│   ├── bundles.html       # Bundle directory viewer
└── firebase.json         # Firebase configuration
```

## Setup

1. Clone the repository:
```powershell
git clone https://github.com/stasis-sword/izgc-webservice.git
cd izgc-webservice
```

2. Install dependencies:
```powershell
npm install
cd functions
npm install
cd ..
```

3. Set up Firebase credentials:
   - Download your Firebase service account key (for emulation):
      ```powershell
      gcloud iam service-accounts keys create service_account.json `
      --iam-account=izgc-scheduler@YOUR_PROJECT_ID.iam.gserviceaccount.com
      ```
   - Set up and download a key for a scheduled jobs service account (optional)
      ```powershell
      gcloud iam service-accounts create izgc-scheduler `
      --display-name="IZGC Scheduler Service Account"

      gcloud projects add-iam-policy-binding YOUR_PROJECT_ID `
      --member="serviceAccount:izgc-scheduler@YOUR_PROJECT_ID.iam.gserviceaccount.com" `
      --role="roles/cloudfunctions.invoker"

      gcloud iam service-accounts keys create scheduler-service-account-key.json `
      --iam-account=izgc-scheduler@YOUR_PROJECT_ID.iam.gserviceaccount.com
      ```
   - Set the environment variable:
     ```powershell
     # On Windows (PowerShell)
     $env:GOOGLE_APPLICATION_CREDENTIALS="path/to/your/service_account.json"
     
     # On Unix/Linux/MacOS
     export GOOGLE_APPLICATION_CREDENTIALS="path/to/your/service_account.json"
     ```
   - Set the function config variables for your project:
     ```powershell
     # get email and key from scheduler-service-account-key.json
     firebase functions:config:set project.id="YOUR_PROJECT_ID" `
     service_account.email="SERVICE_ACCOUNT_EMAIL" `
     service_account.private_key="SERVICE_ACCOUNT_PRIVATE_KEY"
     ```

4. Set up imp_tools Cloud Run:
   - In an appropriate directory: `git clone https://github.com/stasis-sword/imp_tools`
   - Follow the setup instructions for that project (relies on Firestore DB)
   - Set it as an environment variable for your app with `firebase functions:config:set imp_tools.api="YOUR_IMP_TOOLS_APP_URL"`

## Development

To test locally:
```powershell
firebase serve
```

## Deployment

Deploy to Firebase:
```powershell
firebase deploy
```

This will:
1. Deploy the Cloud Functions
2. Set up Firebase Hosting
3. Configure the scheduled job

## Simplified Bundle Flow

1. **Bundle Generation**:
   - Admin triggers generation through the web interface
   - Firebase Function calls Cloud Run API for bundle data
   - Function saves the bundle data as JSON files in the public/bundles directory
   - Firebase Hosting serves these files as static assets with caching

2. **Bundle Browsing**:
   - The web interface provides a link to a dedicated bundle directory page
   - Users can browse and access all available bundles directly
   - Directory browsing is enabled for the /bundles directory

3. **Bundle Access**:
   - Clients access bundles directly from Firebase Hosting
   - Hosting provides caching and fast delivery through CDN

Bundles are automatically regenerated daily via a scheduled function.

## Using Bundles in Your Application

Bundles are available at:
```
https://YOUR_PROJECT.web.app/bundles/imps_[ImpName]_trophies[Year].json
```

Example:
```javascript
// In your web application
const bundleResponse = await fetch('/bundles/imps_Arch_Nemesis_trophies2025.json');
const bundleData = await bundleResponse.text();
await firebase.firestore().loadBundle(bundleData);
```

## Contributing

1. Fork the repository
2. Create a feature branch
3. Commit your changes
4. Push to the branch
5. Create a Pull Request

## License

MIT License - see LICENSE file for details 